/**
 * Shift Report Draft Auto-Save
 *
 * Persists in-progress shift report form data to localStorage so work
 * isn't lost when connectivity drops, the browser tab closes, or the
 * user navigates away. Drafts are keyed by shift ID.
 *
 * For full offline submission (queuing reports when offline and syncing
 * when back online), see shiftReportOfflineQueue.ts.
 */

const DRAFT_KEY_PREFIX = 'shift-report-draft-';
const DRAFT_INDEX_KEY = 'shift-report-draft-index';
const EQUIPMENT_CHECK_DRAFT_KEY_PREFIX = 'equipment-check-draft-';
const MAX_DRAFTS = 20;

export interface ShiftReportDraft {
  shiftId: string;
  shiftLabel: string;
  formData: Record<string, unknown>;
  crewSelections: string[];
  traineeEvals: Record<string, unknown>;
  crewRemarks: Record<string, string>;
  /** Calls the officer typed over a member's derived figure, as typed. */
  memberCalls?: Record<string, string>;
  /** The same for their hours. */
  memberHours?: Record<string, string>;
  savedAt: number;
}

function getDraftKey(shiftId: string): string {
  return `${DRAFT_KEY_PREFIX}${shiftId}`;
}

/**
 * SEC: set from the start of a sign-out, an expired session or another
 * member signing in, until a member is signed in again in this tab. The
 * purge that follows deletes every draft and then the member is signed out,
 * which unmounts an open report; its save on close, or an autosave landing
 * during the purge, would otherwise write the notes back for the next person
 * at a shared station computer.
 *
 * Kept in this tab rather than read from `has_session`, which every tab
 * shares: a session check that fails offline in another tab clears that flag
 * without signing this tab out, and an open report here must keep saving.
 * A purge in another tab is a sign-out there and deletes the drafts this tab
 * writes too, so it is announced under PURGE_ANNOUNCE_KEY and blocks saves
 * here as well (a storage event reaches every tab but the writer).
 */
let savesBlocked = false;
const PURGE_ANNOUNCE_KEY = 'member-data-purged-at';

export function blockDraftSaves(): void {
  savesBlocked = true;
  try {
    localStorage.setItem(PURGE_ANNOUNCE_KEY, String(Date.now()));
  } catch {
    // localStorage unavailable — this tab is still blocked
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === PURGE_ANNOUNCE_KEY && event.newValue !== null) savesBlocked = true;
  });
}

export function allowDraftSaves(): void {
  savesBlocked = false;
}

export function saveDraft(draft: ShiftReportDraft): void {
  if (savesBlocked) return;
  try {
    localStorage.setItem(getDraftKey(draft.shiftId), JSON.stringify(draft));

    const index: string[] = JSON.parse(localStorage.getItem(DRAFT_INDEX_KEY) || '[]') as string[];
    if (!index.includes(draft.shiftId)) {
      index.push(draft.shiftId);
    }

    while (index.length > MAX_DRAFTS) {
      const oldest = index.shift();
      if (oldest) localStorage.removeItem(getDraftKey(oldest));
    }

    localStorage.setItem(DRAFT_INDEX_KEY, JSON.stringify(index));
  } catch {
    // localStorage full or unavailable — silent fail
  }
}

export function loadDraft(shiftId: string): ShiftReportDraft | null {
  try {
    const raw = localStorage.getItem(getDraftKey(shiftId));
    if (!raw) return null;
    return JSON.parse(raw) as ShiftReportDraft;
  } catch {
    return null;
  }
}

export function deleteDraft(shiftId: string): void {
  try {
    localStorage.removeItem(getDraftKey(shiftId));
    const index: string[] = JSON.parse(localStorage.getItem(DRAFT_INDEX_KEY) || '[]') as string[];
    const filtered = index.filter((id) => id !== shiftId);
    localStorage.setItem(DRAFT_INDEX_KEY, JSON.stringify(filtered));
  } catch {
    // silent fail
  }
}

/**
 * Remove every saved member-data draft on this device.
 *
 * SEC (FE-6): shift-report and equipment-check drafts hold member PII and
 * operational notes in localStorage, which is shared by every user of the
 * browser profile. Station computers are shared by whoever is on duty, so
 * drafts must not outlive the session that created them. Called from the
 * logout purge; returns how many were discarded so the UI can say so rather
 * than destroying work silently.
 */
export function clearAllDrafts(): number {
  let removed = 0;
  try {
    const rawIndex = localStorage.getItem(DRAFT_INDEX_KEY);
    if (rawIndex) {
      try {
        const parsed: unknown = JSON.parse(rawIndex);
        if (Array.isArray(parsed)) {
          parsed.forEach((shiftId) => {
            if (typeof shiftId !== 'string') return;
            const key = getDraftKey(shiftId);
            if (localStorage.getItem(key) !== null) removed += 1;
            localStorage.removeItem(key);
          });
        }
      } catch {
        // A corrupt index must never prevent the namespace sweep below.
      }
    }
    localStorage.removeItem(DRAFT_INDEX_KEY);

    // Belt and braces: the index can drift from reality if a write failed
    // part-way or contains malformed JSON, so sweep every sensitive namespace.
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(DRAFT_KEY_PREFIX) || key.startsWith(EQUIPMENT_CHECK_DRAFT_KEY_PREFIX))) {
        localStorage.removeItem(key);
        removed += 1;
      }
    }
    return removed;
  } catch {
    return removed;
  }
}
