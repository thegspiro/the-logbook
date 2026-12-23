/**
 * Workflow review W79: My Training printed a record's stored status code
 * ("completed", "in progress" with only its first underscore replaced).
 */

import { describe, it, expect } from 'vitest';
import { SubmissionStatus } from '../constants/enums';
import { getTrainingStatusLabel } from './trainingColors';

describe('getTrainingStatusLabel (W79)', () => {
  it('names the record, enrolment and submission statuses', () => {
    expect(getTrainingStatusLabel('completed')).toBe('Completed');
    expect(getTrainingStatusLabel('in_progress')).toBe('In progress');
    expect(getTrainingStatusLabel('pending_review')).toBe('Pending review');
    expect(getTrainingStatusLabel('revision_requested')).toBe('Revision requested');
  });

  it('names every pipeline enrollment and requirement-progress status', () => {
    // EnrollmentStatus and RequirementProgressStatus in backend/app/models/training.py.
    // The Pipeline Progress card on My Training showed these as lower-case codes.
    expect(getTrainingStatusLabel('expired')).toBe('Expired');
    expect(getTrainingStatusLabel('on_hold')).toBe('On hold');
    expect(getTrainingStatusLabel('withdrawn')).toBe('Withdrawn');
    expect(getTrainingStatusLabel('not_started')).toBe('Not started');
    expect(getTrainingStatusLabel('verified')).toBe('Verified');
    expect(getTrainingStatusLabel('waived')).toBe('Waived');
  });

  // My Training lists a member's own submissions, saved drafts among them.
  it('names every submission status, a draft included', () => {
    for (const status of Object.values(SubmissionStatus)) {
      expect(getTrainingStatusLabel(status)).toMatch(/^[A-Z]/);
    }
  });

  it('reads an unknown status as itself, every underscore replaced', () => {
    expect(getTrainingStatusLabel('on_extended_leave')).toBe('on extended leave');
  });
});
