import { describe, it, expect, beforeEach } from 'vitest';
import { clearAllDrafts, loadDraft, saveDraft, type ShiftReportDraft } from './shiftReportDrafts';

const draft = (shiftId: string): ShiftReportDraft => ({
  shiftId,
  shiftLabel: '',
  formData: { shift_id: shiftId, officer_narrative: 'Radio fault on Engine 5' },
  crewSelections: [],
  traineeEvals: {},
  crewRemarks: {},
  memberCalls: {},
  savedAt: Date.now(),
});

describe('shiftReportDrafts — sign-out', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves a draft while a member is signed in', () => {
    localStorage.setItem('has_session', '1');
    saveDraft(draft('sh1'));
    expect(loadDraft('sh1')?.formData.officer_narrative).toBe('Radio fault on Engine 5');
  });

  // Sign-out clears the session flag, purges drafts, then signs the member
  // out, which unmounts an open report; its save on close (or an autosave
  // landing during the purge) wrote the notes back for the next person at a
  // shared station computer to read.
  it('writes nothing once sign-out has begun', () => {
    localStorage.setItem('has_session', '1');
    saveDraft(draft('sh1'));
    localStorage.removeItem('has_session');
    clearAllDrafts();

    saveDraft(draft('sh1'));

    expect(loadDraft('sh1')).toBeNull();
    expect(localStorage.getItem('shift-report-draft-index')).toBeNull();
  });
});
