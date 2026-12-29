import { describe, it, expect } from 'vitest';
import type { EventTemplate } from '../types/event';
import { DEFAULT_TRAINING_DETAILS } from '../components/training-event/trainingDetailsModel';
import { templateToInitialData, templateToInitialTraining } from './eventTemplates';

const template = (patch: Partial<EventTemplate> = {}): EventTemplate => ({
  id: 't1',
  organization_id: 'org',
  name: 'Monthly Drill',
  event_type: 'training',
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  require_checkout: false,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  is_active: true,
  created_at: '',
  updated_at: '',
  ...patch,
});

const DETAILS = {
  course_mode: 'oneoff' as const,
  course_id: null,
  course_name: 'Rope Rescue',
  course_code: 'RR-1',
  training_type: 'refresher',
  credit_hours: 2.5,
  credit_hours_source: 'manual' as const,
  instructor_id: 'm-1',
  instructor: 'Owen Kittredge',
  issues_certification: true,
  certification_number_prefix: 'RR-',
  issuing_agency: 'State Academy',
  expiration_months: 12,
};

describe('templateToInitialTraining', () => {
  it('maps every carried field and leaves the rest at their defaults', () => {
    expect(templateToInitialTraining(template({ training_details: DETAILS }))).toEqual({
      ...DEFAULT_TRAINING_DETAILS,
      course_mode: 'oneoff',
      course_name: 'Rope Rescue',
      course_code: 'RR-1',
      training_type: 'refresher',
      credit_hours: '2.5',
      credit_hours_source: 'manual',
      instructor_id: 'm-1',
      instructor: 'Owen Kittredge',
      issues_certification: true,
      certification_number_prefix: 'RR-',
      issuing_agency: 'State Academy',
      expiration_months: '12',
    });
  });

  it('has nothing to fill for a template saved without training details', () => {
    expect(templateToInitialTraining(template({ training_details: null }))).toBeUndefined();
    expect(templateToInitialTraining(template())).toBeUndefined();
  });

  it('has nothing to fill for any type but Training', () => {
    expect(
      templateToInitialTraining(template({ event_type: 'business_meeting', training_details: DETAILS }))
    ).toBeUndefined();
  });
});

describe('templateToInitialData', () => {
  it("carries a restricted template's positions, attendance mode and link", () => {
    const data = templateToInitialData(
      template({
        is_restricted: true,
        audience_position_ids: ['pos-trustee'],
        attendance_mode: 'hybrid',
        virtual_meeting_url: 'https://meet.example.org/board',
        minutes_publish_target: 'library',
      }),
      'UTC'
    );
    expect(data).toEqual(
      expect.objectContaining({
        is_restricted: true,
        audience_position_ids: ['pos-trustee'],
        attendance_mode: 'hybrid',
        virtual_meeting_url: 'https://meet.example.org/board',
        minutes_publish_target: 'library',
      })
    );
  });

  it('opens an older template as an open, in-person meeting', () => {
    const data = templateToInitialData(template(), 'UTC');
    expect(data).toEqual(
      expect.objectContaining({
        is_restricted: false,
        audience_position_ids: [],
        attendance_mode: 'in_person',
        minutes_publish_target: 'none',
      })
    );
    expect(data.virtual_meeting_url).toBeUndefined();
  });

  it("carries an outreach template's signup sheet, as copies", () => {
    const roles = [
      { role: 'tour_guide', count: 2 },
      { role: 'greeter', count: 1, essential: false },
    ];
    const data = templateToInitialData(template({ event_type: 'public_education', staffing_roles: roles }), 'UTC');
    expect(data.staffing_roles).toEqual(roles);
    expect(data.staffing_roles?.[0]).not.toBe(roles[0]);
  });

  it('carries no sheet for a template saved without one', () => {
    expect(templateToInitialData(template({ staffing_roles: null }), 'UTC').staffing_roles).toBeUndefined();
    expect(templateToInitialData(template({ staffing_roles: [] }), 'UTC').staffing_roles).toBeUndefined();
    expect(templateToInitialData(template(), 'UTC').staffing_roles).toBeUndefined();
  });

  it("carries a template's volunteer setup time, and none for a template without one", () => {
    expect(
      templateToInitialData(template({ default_volunteer_setup_minutes: 45 }), 'UTC').volunteer_setup_minutes
    ).toBe(45);
    expect(
      templateToInitialData(template({ default_volunteer_setup_minutes: null }), 'UTC').volunteer_setup_minutes
    ).toBeUndefined();
    expect(templateToInitialData(template(), 'UTC').volunteer_setup_minutes).toBeUndefined();
  });

  it('carries the category, member types, answers and guest sign-in it was saved with', () => {
    const settings = {
      custom_category: 'open_house',
      is_mandatory: true,
      mandatory_membership_types: ['senior'],
      allowed_rsvp_statuses: ['going' as const, 'maybe' as const],
      allow_guest_check_in: true,
      guest_check_in_creates_prospect: true,
    };
    expect(templateToInitialData(template(settings), 'UTC')).toEqual(expect.objectContaining(settings));
  });

  it('opens a template that stored none of them on the event form defaults', () => {
    const data = templateToInitialData(
      template({ custom_category: null, mandatory_membership_types: null, allowed_rsvp_statuses: null }),
      'UTC'
    );
    expect(data.custom_category).toBeUndefined();
    expect(data.mandatory_membership_types).toBeUndefined();
    expect(data.allowed_rsvp_statuses).toEqual(['going', 'not_going']);
    expect(data.allow_guest_check_in).toBe(false);
    expect(data.guest_check_in_creates_prospect).toBe(false);
  });
});
