import { describe, it, expect } from 'vitest';
import { mapElectionPackageResponse, mapProspectToApplicant } from './api';
import type { BackendElectionPackageResponse, BackendProspectResponse, BackendStepProgressResponse } from '../types';
import { StepProgressStatus } from '../types';

/** Helper to build a minimal BackendStepProgressResponse */
function makeStepProgress(
  overrides: Partial<BackendStepProgressResponse> & { id: string; step_id: string; status: StepProgressStatus }
): BackendStepProgressResponse {
  return {
    prospect_id: 'prospect-1',
    entered_at: null,
    completed_at: null,
    completed_by: null,
    notes: null,
    action_result: null,
    step: {
      id: overrides.step_id,
      pipeline_id: 'pipeline-1',
      name: `Step ${overrides.step_id}`,
      description: null,
      step_type: 'action',
      action_type: 'custom',
      is_first_step: false,
      is_final_step: false,
      sort_order: 0,
      email_template_id: null,
      required: true,
      config: null,
      inactivity_timeout_days: null,
      notify_prospect_on_completion: false,
      public_visible: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

/** step_progress whose nested step carries a specific sort_order. */
function makeStepProgressAt(
  sortOrder: number,
  overrides: Partial<BackendStepProgressResponse> & { id: string; step_id: string; status: StepProgressStatus }
): BackendStepProgressResponse {
  const progress = makeStepProgress(overrides);
  return progress.step ? { ...progress, step: { ...progress.step, sort_order: sortOrder } } : progress;
}

/** Helper to build a minimal BackendProspectResponse */
function makeProspectResponse(stepProgress: BackendStepProgressResponse[]): BackendProspectResponse {
  return {
    target_role_id: null,
    target_role_name: null,
    deactivated_at: null,
    deactivated_reason: null,
    reactivated_at: null,
    withdrawn_at: null,
    withdrawal_reason: null,
    id: 'prospect-1',
    organization_id: 'org-1',
    pipeline_id: 'pipeline-1',
    first_name: 'Jane',
    last_name: 'Doe',
    email: 'jane@example.com',
    phone: null,
    mobile: null,
    date_of_birth: null,
    address_street: null,
    address_city: null,
    address_state: null,
    address_zip: null,
    interest_reason: null,
    referral_source: null,
    referred_by: null,
    desired_membership_type: null,
    notes: null,
    current_step_id: 'step-1',
    status: 'active',
    metadata: null,
    form_submission_id: null,
    transferred_user_id: null,
    transferred_at: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    current_step: null,
    step_progress: stepProgress,
    pipeline_name: 'Default Pipeline',
  };
}

describe('mapProspectToApplicant', () => {
  it('carries the mobile number, which the edit form would otherwise show blank and save as cleared', () => {
    expect(mapProspectToApplicant({ ...makeProspectResponse([]), mobile: '703-555-0142' }).mobile).toBe('703-555-0142');
  });

  it('preserves current-stage requirements for advance guidance', () => {
    const response = makeProspectResponse([]);
    response.current_step = {
      id: 'step-1',
      pipeline_id: 'pipeline-1',
      name: 'Committee Interviews',
      description: null,
      step_type: 'interview_requirement',
      action_type: null,
      is_first_step: true,
      is_final_step: false,
      sort_order: 0,
      email_template_id: null,
      required: true,
      config: { required_count: 2 },
      inactivity_timeout_days: null,
      notify_prospect_on_completion: false,
      public_visible: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    const applicant = mapProspectToApplicant(response);

    expect(applicant.current_stage_config).toEqual({ required_count: 2 });
  });

  it('keeps every earlier set of form answers, newest first, after the current one', () => {
    const progress = makeStepProgressAt(1, { id: 'sp-1', step_id: 'step-1', status: StepProgressStatus.COMPLETED });
    progress.step = { ...progress.step, step_type: 'form_submission' } as typeof progress.step;
    progress.action_result = {
      form_submission_id: 's3',
      mapped_data: { first_name: 'Cy' },
      earlier_answers: [
        { form_submission_id: 's1', mapped_data: { first_name: 'Al' }, answers_submitted_at: '2026-01-02T00:00:00Z' },
        { form_submission_id: 's2', mapped_data: { first_name: 'Bo' }, answers_submitted_at: '2026-01-03T00:00:00Z' },
        { form_submission_id: 's0', mapped_data: null },
      ],
    };

    const artifacts = mapProspectToApplicant(makeProspectResponse([progress])).stage_history[0]?.artifacts ?? [];

    expect(artifacts.map((a) => [a.name, a.data?.['first_name'], a.created_at])).toEqual([
      ['Membership Interest Form', 'Cy', progress.completed_at ?? progress.created_at],
      ['Earlier answers', 'Bo', '2026-01-03T00:00:00Z'],
      ['Earlier answers', 'Al', '2026-01-02T00:00:00Z'],
    ]);
  });

  it('orders stage_history by the step sort_order, not the API order', () => {
    // The API returns step_progress in whatever order the database hands it
    // over. The drawer draws stage_history as a left-to-right progress track,
    // so an unsorted list pictured an applicant's pipeline running out of
    // order — Background & Medical first, Application Received fourth.
    const stepProgress = [
      makeStepProgressAt(3, { id: 'sp-c', step_id: 'step-c', status: StepProgressStatus.IN_PROGRESS }),
      makeStepProgressAt(1, {
        id: 'sp-a',
        step_id: 'step-a',
        status: StepProgressStatus.COMPLETED,
        completed_at: '2026-01-02T00:00:00Z',
      }),
      makeStepProgressAt(2, {
        id: 'sp-b',
        step_id: 'step-b',
        status: StepProgressStatus.COMPLETED,
        completed_at: '2026-01-03T00:00:00Z',
      }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.stage_history.map((entry) => entry.stage_id)).toEqual(['step-a', 'step-b', 'step-c']);
  });

  it('carries the progress status through, not just the completion stamp', () => {
    // The drawer ticks a stage and counts it as completed from this field
    // rather than from completed_at, because a stamp outlives the completion
    // it recorded — regress used to leave one behind on a stage the applicant
    // had been moved back onto.
    const stepProgress = [
      makeStepProgressAt(0, {
        id: 'sp-1',
        step_id: 'step-1',
        status: StepProgressStatus.IN_PROGRESS,
        completed_at: '2026-01-02T00:00:00Z',
      }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.stage_history[0]?.status).toBe(StepProgressStatus.IN_PROGRESS);
  });

  it('excludes PENDING steps from stage_history', () => {
    const stepProgress = [
      makeStepProgress({ id: 'sp-1', step_id: 'step-1', status: StepProgressStatus.IN_PROGRESS }),
      makeStepProgress({ id: 'sp-2', step_id: 'step-2', status: StepProgressStatus.PENDING }),
      makeStepProgress({ id: 'sp-3', step_id: 'step-3', status: StepProgressStatus.PENDING }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.stage_history).toHaveLength(1);
    expect(result.stage_history[0]?.stage_id).toBe('step-1');
  });

  it('sets total_stages to the full step_progress count including PENDING', () => {
    const stepProgress = [
      makeStepProgress({
        id: 'sp-1',
        step_id: 'step-1',
        status: StepProgressStatus.COMPLETED,
        completed_at: '2026-01-02T00:00:00Z',
      }),
      makeStepProgress({ id: 'sp-2', step_id: 'step-2', status: StepProgressStatus.IN_PROGRESS }),
      makeStepProgress({ id: 'sp-3', step_id: 'step-3', status: StepProgressStatus.PENDING }),
      makeStepProgress({ id: 'sp-4', step_id: 'step-4', status: StepProgressStatus.PENDING }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.total_stages).toBe(4);
    expect(result.stage_history).toHaveLength(2);
  });

  it('includes COMPLETED and SKIPPED steps in stage_history', () => {
    const stepProgress = [
      makeStepProgress({
        id: 'sp-1',
        step_id: 'step-1',
        status: StepProgressStatus.COMPLETED,
        completed_at: '2026-01-02T00:00:00Z',
      }),
      makeStepProgress({ id: 'sp-2', step_id: 'step-2', status: StepProgressStatus.SKIPPED }),
      makeStepProgress({ id: 'sp-3', step_id: 'step-3', status: StepProgressStatus.IN_PROGRESS }),
      makeStepProgress({ id: 'sp-4', step_id: 'step-4', status: StepProgressStatus.PENDING }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.stage_history).toHaveLength(3);
    expect(result.stage_history.map((s) => s.stage_id)).toEqual(['step-1', 'step-2', 'step-3']);
  });

  it('returns empty stage_history when all steps are PENDING', () => {
    const stepProgress = [
      makeStepProgress({ id: 'sp-1', step_id: 'step-1', status: StepProgressStatus.PENDING }),
      makeStepProgress({ id: 'sp-2', step_id: 'step-2', status: StepProgressStatus.PENDING }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.stage_history).toHaveLength(0);
    expect(result.total_stages).toBe(2);
  });

  it('handles null step_progress gracefully', () => {
    const data = makeProspectResponse([]);
    data.step_progress = null;

    const result = mapProspectToApplicant(data);

    expect(result.stage_history).toHaveLength(0);
    expect(result.total_stages).toBe(0);
  });

  it('maps stage_history entry fields correctly', () => {
    const stepProgress = [
      makeStepProgress({
        id: 'sp-1',
        step_id: 'step-1',
        status: StepProgressStatus.COMPLETED,
        entered_at: '2026-01-01T00:00:00Z',
        completed_at: '2026-01-02T12:00:00Z',
        completed_by: 'user-42',
        notes: 'Approved by chief',
        step: {
          id: 'step-1',
          pipeline_id: 'pipeline-1',
          name: 'Application Review',
          description: null,
          step_type: 'approval',
          action_type: null,
          is_first_step: true,
          is_final_step: false,
          sort_order: 0,
          email_template_id: null,
          required: true,
          config: null,
          inactivity_timeout_days: null,
          notify_prospect_on_completion: false,
          public_visible: false,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
        created_at: '2026-01-01T00:00:00Z',
      }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));
    const entry = result.stage_history[0];

    expect(entry).toBeDefined();
    expect(entry?.id).toBe('sp-1');
    expect(entry?.stage_id).toBe('step-1');
    expect(entry?.stage_name).toBe('Application Review');
    expect(entry?.stage_type).toBe('manual_approval');
    expect(entry?.entered_at).toBe('2026-01-01T00:00:00Z');
    expect(entry?.completed_at).toBe('2026-01-02T12:00:00Z');
    expect(entry?.completed_by).toBe('user-42');
    expect(entry?.notes).toBe('Approved by chief');
  });

  // Every stage's row is created with the application, so created_at is the
  // application date on all of them.
  it('dates each stage from when it was reached, not from the application', () => {
    const applied = '2026-11-25T14:00:00Z';
    const stepProgress = [
      makeStepProgress({
        id: 'sp-1',
        step_id: 'step-1',
        status: StepProgressStatus.COMPLETED,
        created_at: applied,
        entered_at: applied,
        completed_at: '2026-12-03T15:00:00Z',
      }),
      makeStepProgress({
        id: 'sp-2',
        step_id: 'step-2',
        status: StepProgressStatus.IN_PROGRESS,
        created_at: applied,
        entered_at: '2026-12-03T15:00:00Z',
      }),
    ];

    const result = mapProspectToApplicant({
      ...makeProspectResponse(stepProgress),
      current_step_id: 'step-2',
      created_at: applied,
    });

    expect(result.stage_history.map((entry) => entry.entered_at)).toEqual([applied, '2026-12-03T15:00:00Z']);
    expect(result.stage_entered_at).toBe('2026-12-03T15:00:00Z');
  });

  it('gives no entry date to an applicant who is on no stage', () => {
    const result = mapProspectToApplicant({ ...makeProspectResponse([]), current_step_id: null });

    expect(result.stage_entered_at).toBeUndefined();
  });

  it('falls back to manual_approval when step is null', () => {
    const stepProgress = [
      makeStepProgress({
        id: 'sp-1',
        step_id: 'step-1',
        status: StepProgressStatus.IN_PROGRESS,
        step: null,
      }),
    ];

    const result = mapProspectToApplicant(makeProspectResponse(stepProgress));

    expect(result.stage_history).toHaveLength(1);
    expect(result.stage_history[0]?.stage_type).toBe('manual_approval');
    expect(result.stage_history[0]?.stage_name).toBe('');
  });

  it('handles object-style status from backend', () => {
    const data = makeProspectResponse([]);
    // Backend sometimes returns status as { value: string }
    data.status = { value: 'on_hold' };

    const result = mapProspectToApplicant(data);

    expect(result.status).toBe('on_hold');
  });
});

describe('mapProspectToApplicant — address', () => {
  // The address was built only when a street was on file, so an applicant who
  // gave a city, state and ZIP but no street had none of it shown.
  it('keeps the address parts that exist when the street is missing', () => {
    const data = makeProspectResponse([]);
    data.address_city = 'Springfield';
    data.address_state = 'IL';
    data.address_zip = '62701';

    expect(mapProspectToApplicant(data).address).toEqual({
      street: undefined,
      city: 'Springfield',
      state: 'IL',
      zip_code: '62701',
    });
  });

  it('has no address when no part of one is on file', () => {
    expect(mapProspectToApplicant(makeProspectResponse([])).address).toBeUndefined();
  });
});

/** Helper to build a minimal BackendElectionPackageResponse */
function makeElectionPackageResponse(
  overrides: Partial<BackendElectionPackageResponse> = {}
): BackendElectionPackageResponse {
  return {
    id: 'pkg-1',
    prospect_id: 'prospect-1',
    pipeline_id: 'pipeline-1',
    step_id: 'step-1',
    election_id: 'election-1',
    election_title: 'Membership Vote — September Business Meeting',
    election_end_date: '2026-10-01T18:28:41Z',
    election_status: 'closed',
    status: 'not_elected',
    applicant_snapshot: { first_name: 'Devon', last_name: 'Marsh' },
    coordinator_notes: null,
    package_config: null,
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-22T00:00:00Z',
    ...overrides,
  };
}

describe('mapElectionPackageResponse', () => {
  // ElectionPackageSection renders the ballot link behind
  // `election_id && election_title`. The mapper used to copy the id alone, so
  // that guard was permanently false and no package in any outcome state named
  // the ballot that decided it -- while the backend had been sending all four
  // fields the whole time.
  it('carries every field describing the election, not just its id', () => {
    const result = mapElectionPackageResponse(makeElectionPackageResponse());

    expect(result.election_id).toBe('election-1');
    expect(result.election_title).toBe('Membership Vote — September Business Meeting');
    expect(result.election_end_date).toBe('2026-10-01T18:28:41Z');
    expect(result.election_status).toBe('closed');
  });

  it('leaves the election fields undefined for a package on no ballot', () => {
    const result = mapElectionPackageResponse(
      makeElectionPackageResponse({
        election_id: null,
        election_title: null,
        election_end_date: null,
        election_status: null,
        status: 'draft',
      })
    );

    expect(result.election_id).toBeUndefined();
    expect(result.election_title).toBeUndefined();
    expect(result.election_end_date).toBeUndefined();
    expect(result.election_status).toBeUndefined();
  });

  it('carries the follow-up answers a package was assembled with', () => {
    const forms = [
      { form_name: 'Background', stage_name: 'Background', answers: [{ label: 'Why?', answer: 'Moved' }] },
    ];

    const result = mapElectionPackageResponse(
      makeElectionPackageResponse({
        applicant_snapshot: { first_name: 'Devon', last_name: 'Marsh', follow_up_forms: forms },
      })
    );

    expect(result.follow_up_forms).toEqual(forms);
  });

  it('leaves follow-up answers out of a package assembled without them', () => {
    expect(mapElectionPackageResponse(makeElectionPackageResponse()).follow_up_forms).toBeUndefined();
  });
});

describe('mapProspectToApplicant — target role and lifecycle stamps', () => {
  // Seven fields the drawer and the conversion dialog read. Before the
  // columns landed there was nothing to carry: no schema sent them and no
  // table stored them, so the banners rendered nothing and ConversionModal
  // sent an always-undefined target_role_id, dropping the role silently.
  const withLifecycle = (overrides: Partial<BackendProspectResponse> = {}): BackendProspectResponse => ({
    ...makeProspectResponse([]),
    target_role_id: 'role-1',
    target_role_name: 'Safety Officer',
    deactivated_at: '2026-06-01T08:00:00Z',
    deactivated_reason: 'Lapsed',
    reactivated_at: '2026-07-04T14:15:00Z',
    withdrawn_at: null,
    withdrawal_reason: null,
    ...overrides,
  });

  it('carries the target role and every lifecycle stamp', () => {
    const result = mapProspectToApplicant(withLifecycle());

    expect(result.target_role_id).toBe('role-1');
    expect(result.target_role_name).toBe('Safety Officer');
    expect(result.deactivated_at).toBe('2026-06-01T08:00:00Z');
    expect(result.deactivated_reason).toBe('Lapsed');
    expect(result.reactivated_at).toBe('2026-07-04T14:15:00Z');
  });

  it('leaves an application with no role or history undefined', () => {
    const result = mapProspectToApplicant(
      withLifecycle({
        target_role_id: null,
        target_role_name: null,
        deactivated_at: null,
        deactivated_reason: null,
        reactivated_at: null,
      })
    );

    expect(result.target_role_id).toBeUndefined();
    expect(result.target_role_name).toBeUndefined();
    expect(result.deactivated_at).toBeUndefined();
    expect(result.deactivated_reason).toBeUndefined();
    expect(result.reactivated_at).toBeUndefined();
  });

  it('keeps a deactivation alongside a later reactivation', () => {
    // The drawer's Details block renders them as a history pair, so the
    // reactivation must not read as having replaced the deactivation.
    const result = mapProspectToApplicant(withLifecycle());

    expect(result.deactivated_at).toBe('2026-06-01T08:00:00Z');
    expect(result.reactivated_at).toBe('2026-07-04T14:15:00Z');
  });
});

describe('mapProspectToApplicant referral fields', () => {
  it('carries referral source, interest reason and the referrer name', () => {
    const response = makeProspectResponse([]);
    response.referral_source = 'Attended: Spring Open House';
    response.interest_reason = 'Grew up next to the station.';
    response.referred_by = 'user-9';
    response.referred_by_name = 'Jordan Avery';

    const applicant = mapProspectToApplicant(response);

    expect(applicant.referral_source).toBe('Attended: Spring Open House');
    expect(applicant.interest_reason).toBe('Grew up next to the station.');
    expect(applicant.referred_by_name).toBe('Jordan Avery');
  });

  it('leaves blanks and an unnamed referrer undefined', () => {
    const response = makeProspectResponse([]);
    response.referral_source = '';
    response.interest_reason = null;
    response.referred_by = 'user-elsewhere';
    response.referred_by_name = null;

    const applicant = mapProspectToApplicant(response);

    expect(applicant.referral_source).toBeUndefined();
    expect(applicant.interest_reason).toBeUndefined();
    expect(applicant.referred_by_name).toBeUndefined();
  });
});

describe('mapProspectToApplicant — who completed a stage', () => {
  it('carries the name of the member who completed it', () => {
    const applicant = mapProspectToApplicant(
      makeProspectResponse([
        makeStepProgress({
          id: 'sp-1',
          step_id: 'step-1',
          status: StepProgressStatus.COMPLETED,
          completed_at: '2026-01-02T00:00:00Z',
          completed_by: 'user-9',
          completed_by_name: 'Casey Chief',
        }),
      ])
    );

    expect(applicant.stage_history[0]?.completed_by_name).toBe('Casey Chief');
  });
});
