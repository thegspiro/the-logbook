import { describe, it, expect, beforeEach } from 'vitest';
import {
  allowDraftSaves,
  blockDraftSaves,
  clearAllDrafts,
  loadDraft,
  saveDraft,
  type ShiftReportDraft,
} from './shiftReportDrafts';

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
    allowDraftSaves();
  });

  it('saves a draft while a member is signed in', () => {
    saveDraft(draft('sh1'));
    expect(loadDraft('sh1')?.formData.officer_narrative).toBe('Radio fault on Engine 5');
  });

  // Sign-out purges drafts, then signs the member out, which unmounts an
  // open report; its save on close (or an autosave landing during the purge)
  // wrote the notes back for the next person at a shared station computer.
  it('writes nothing once sign-out has begun', () => {
    saveDraft(draft('sh1'));
    blockDraftSaves();
    clearAllDrafts();

    saveDraft(draft('sh1'));

    expect(loadDraft('sh1')).toBeNull();
    expect(localStorage.getItem('shift-report-draft-index')).toBeNull();
  });

  // has_session is shared by every tab, and a session check that fails
  // offline in another tab clears it without signing this tab out. An open
  // report here must keep saving what the officer types.
  it("keeps saving after another tab's session check fails offline", () => {
    localStorage.setItem('has_session', '1');
    localStorage.removeItem('has_session');

    saveDraft(draft('sh1'));

    expect(loadDraft('sh1')?.formData.officer_narrative).toBe('Radio fault on Engine 5');
  });

  // A sign-out in another tab purges the drafts this tab can also write, so
  // a report still open here must stop saving too. The flag above is kept in
  // its own tab, so the purge is announced through storage.
  it('writes nothing after another tab signs out', () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'member-data-purged-at', newValue: '1700000000000' }));

    saveDraft(draft('sh1'));

    expect(loadDraft('sh1')).toBeNull();
  });

  it('announces a sign-out to the other tabs', () => {
    blockDraftSaves();

    expect(localStorage.getItem('member-data-purged-at')).not.toBeNull();
  });

  it('saves again once a member signs in', () => {
    blockDraftSaves();
    allowDraftSaves();

    saveDraft(draft('sh1'));

    expect(loadDraft('sh1')).not.toBeNull();
  });
});
