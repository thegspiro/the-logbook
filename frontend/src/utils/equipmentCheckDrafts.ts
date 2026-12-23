/**
 * Durable equipment-check drafts.
 *
 * Drafts are retained for seven days. This is long enough to recover work
 * after an interrupted tour without leaving operational notes indefinitely on
 * a shared station. Ownership and template revision are checked before any
 * payload is returned to the caller.
 */
import { isStandaloneDraft } from './equipmentCheckDraftKey';
import { openOfflineDb, STORE_EQUIPMENT_CHECK_DRAFTS } from './offlineDb';

export const EQUIPMENT_CHECK_DRAFT_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;

export interface EquipmentCheckDraftIdentity {
  organizationId: string;
  userId: string;
  shiftId: string;
  templateId: string;
  templateRevision: string;
}

export interface EquipmentCheckDraft<T> extends EquipmentCheckDraftIdentity {
  id: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  contents: T;
}

function draftId(identity: EquipmentCheckDraftIdentity): string {
  return [identity.organizationId, identity.userId, identity.shiftId, identity.templateId, identity.templateRevision]
    .map(encodeURIComponent)
    .join('|');
}

function sameChecklist(draft: EquipmentCheckDraft<unknown>, identity: EquipmentCheckDraftIdentity): boolean {
  return draft.shiftId === identity.shiftId && draft.templateId === identity.templateId;
}

/**
 * Whose work this is — the half of the key that carries a privacy consequence.
 *
 * A station tablet is shared. A draft written by another member, or under
 * another organization, must never be surfaced to the person now holding the
 * device, so those are purged on sight. A draft written by *this* member under
 * an older template revision is the opposite case: it is their own in-progress
 * check, and destroying it is the data loss this module exists to prevent.
 */
function sameOwner(draft: EquipmentCheckDraft<unknown>, identity: EquipmentCheckDraftIdentity): boolean {
  return draft.organizationId === identity.organizationId && draft.userId === identity.userId;
}

export async function saveEquipmentCheckDraft<T>(
  identity: EquipmentCheckDraftIdentity,
  contents: T,
  now = Date.now()
): Promise<EquipmentCheckDraft<T>> {
  const db = await openOfflineDb();
  const id = draftId(identity);
  return new Promise((resolve, reject) => {
    const store = db.transaction(STORE_EQUIPMENT_CHECK_DRAFTS, 'readwrite').objectStore(STORE_EQUIPMENT_CHECK_DRAFTS);
    const read = store.get(id);
    read.onerror = () => reject(read.error ?? new Error('Failed to read equipment-check draft'));
    read.onsuccess = () => {
      const prior = read.result as EquipmentCheckDraft<T> | undefined;
      const draft: EquipmentCheckDraft<T> = {
        ...identity,
        id,
        createdAt: prior?.createdAt ?? now,
        updatedAt: now,
        expiresAt: now + EQUIPMENT_CHECK_DRAFT_RETENTION_MS,
        contents,
      };
      const write = store.put(draft);
      write.onsuccess = () => resolve(draft);
      write.onerror = () => reject(write.error ?? new Error('Failed to save equipment-check draft'));
    };
  });
}

export async function loadEquipmentCheckDraft<T>(
  identity: EquipmentCheckDraftIdentity,
  now = Date.now()
): Promise<EquipmentCheckDraft<T> | null> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const store = db.transaction(STORE_EQUIPMENT_CHECK_DRAFTS, 'readwrite').objectStore(STORE_EQUIPMENT_CHECK_DRAFTS);
    const request = store.getAll();
    request.onerror = () => reject(request.error ?? new Error('Failed to load equipment-check drafts'));
    request.onsuccess = () => {
      const drafts = request.result as EquipmentCheckDraft<T>[];
      const wanted = draftId(identity);
      let match: EquipmentCheckDraft<T> | null = null;
      // Same member, same checklist, older template revision. Returned so the
      // caller can reconcile it item by item; it is NOT deleted here, because
      // the caller may not get as far as writing the reconciled draft back.
      let supersededRevision: EquipmentCheckDraft<T> | null = null;
      for (const draft of drafts) {
        if (draft.expiresAt <= now) {
          store.delete(draft.id);
          continue;
        }
        if (!sameChecklist(draft, identity)) continue;
        if (!sameOwner(draft, identity)) {
          store.delete(draft.id);
          continue;
        }
        if (draft.id === wanted) {
          match = draft;
        } else if (!supersededRevision || draft.updatedAt > supersededRevision.updatedAt) {
          supersededRevision = draft;
        }
      }
      // A draft written under the current revision always wins; the older one
      // is only a fallback for the first load after an officer edits the
      // template mid-check.
      resolve(match ?? supersededRevision);
    };
  });
}

/**
 * The checklist version this member's unfinished check on this device began on.
 *
 * Asked before the checklist is loaded, so a check begun before an edit reopens
 * on the questions it was answering. Undefined when there is no draft, or when
 * the device store cannot be read: the check then opens on the current version.
 */
export async function startedDraftRevision(
  identity: Omit<EquipmentCheckDraftIdentity, 'templateRevision'>
): Promise<number | undefined> {
  try {
    const draft = await loadEquipmentCheckDraft({ ...identity, templateRevision: '' });
    const revision = Number(draft?.templateRevision || NaN);
    return Number.isInteger(revision) && revision > 0 ? revision : undefined;
  } catch {
    return undefined;
  }
}

export interface StartedDraft {
  /** Null for a check that belongs to no shift. */
  shiftId: string | null;
  templateId: string;
  /** The truck being checked, where the checklist is one several trucks share. */
  apparatusId?: string | undefined;
  apparatusName?: string | undefined;
  updatedAt: number;
}

interface DraftAnswers {
  results?: Record<string, { status?: string; notes?: string }>;
  seals?: Record<string, { confirmed?: boolean }>;
  overallNotes?: string;
  apparatusId?: string | undefined;
  apparatusName?: string | undefined;
}

/** Opening a checklist saves its carried counts, which are nobody's answer yet. */
function hasAnswers(contents: DraftAnswers | null | undefined): boolean {
  return (
    Object.values(contents?.results ?? {}).some(
      (r) => (r.status != null && r.status !== 'not_checked') || Boolean(r.notes?.trim())
    ) ||
    Object.values(contents?.seals ?? {}).some((s) => s.confirmed) ||
    Boolean(contents?.overallNotes?.trim())
  );
}

/** The checks this member has answered part of on this device, newest first. */
export async function listStartedDrafts(
  owner: Pick<EquipmentCheckDraftIdentity, 'organizationId' | 'userId'>,
  now = Date.now()
): Promise<StartedDraft[]> {
  const db = await openOfflineDb();
  const drafts = await new Promise<EquipmentCheckDraft<DraftAnswers>[]>((resolve, reject) => {
    const request = db
      .transaction(STORE_EQUIPMENT_CHECK_DRAFTS, 'readonly')
      .objectStore(STORE_EQUIPMENT_CHECK_DRAFTS)
      .getAll();
    request.onerror = () => reject(request.error ?? new Error('Failed to list equipment-check drafts'));
    request.onsuccess = () => resolve(request.result as EquipmentCheckDraft<DraftAnswers>[]);
  });
  const newest = new Map<string, StartedDraft>();
  for (const draft of drafts.sort((a, b) => b.updatedAt - a.updatedAt)) {
    const mine = draft.organizationId === owner.organizationId && draft.userId === owner.userId;
    const key = `${draft.shiftId}|${draft.templateId}`;
    if (!mine || draft.expiresAt <= now || newest.has(key) || !hasAnswers(draft.contents)) continue;
    newest.set(key, {
      shiftId: isStandaloneDraft(draft.shiftId) ? null : draft.shiftId,
      templateId: draft.templateId,
      apparatusId: draft.contents?.apparatusId,
      apparatusName: draft.contents?.apparatusName,
      updatedAt: draft.updatedAt,
    });
  }
  return [...newest.values()];
}

/**
 * Discard this member's work on this checklist — every revision of it.
 *
 * Keyed on the exact draft id, this deleted only the revision the caller had
 * open. A draft written before an officer edited the template survived the
 * submission, and `loadEquipmentCheckDraft` hands back exactly that as its
 * superseded-revision fallback when no current-revision draft exists: reopening
 * the checklist after submitting restored answers from the check just filed,
 * and went on doing so for the seven days until it expired.
 */
export async function deleteEquipmentCheckDraft(identity: EquipmentCheckDraftIdentity): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EQUIPMENT_CHECK_DRAFTS, 'readwrite');
    const store = tx.objectStore(STORE_EQUIPMENT_CHECK_DRAFTS);
    const request = store.getAll();
    request.onerror = () => reject(request.error ?? new Error('Failed to delete equipment-check draft'));
    request.onsuccess = () => {
      for (const draft of request.result as EquipmentCheckDraft<unknown>[]) {
        // Another member's draft on this station tablet is not ours to delete
        // here — loadEquipmentCheckDraft purges those on sight, and only for
        // the member actually holding the device.
        if (sameChecklist(draft, identity) && sameOwner(draft, identity)) store.delete(draft.id);
      }
    };
    // Settled on the transaction, not on the deletes being queued. Resolving
    // from `onsuccess` reports success while the writes are still in flight,
    // so an abort left the draft in place and the caller went on to submit —
    // and the next time the member opened that checklist it offered them
    // answers from the check they had already filed.
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete equipment-check draft'));
    tx.onabort = () => reject(tx.error ?? new Error('Equipment-check draft deletion was aborted'));
  });
}

export async function clearAllEquipmentCheckDrafts(): Promise<number> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EQUIPMENT_CHECK_DRAFTS, 'readwrite');
    const store = tx.objectStore(STORE_EQUIPMENT_CHECK_DRAFTS);
    const count = store.count();
    count.onerror = () => reject(count.error ?? new Error('Failed to count equipment-check drafts'));
    count.onsuccess = () => {
      const clear = store.clear();
      clear.onerror = () => reject(clear.error ?? new Error('Failed to clear equipment-check drafts'));
    };
    // Same rule as the delete above, and it matters more here: this runs when
    // a device changes hands, and a count returned before the clear committed
    // would report the previous member's drafts as purged while they are
    // still on the tablet.
    tx.oncomplete = () => resolve(count.result);
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear equipment-check drafts'));
    tx.onabort = () => reject(tx.error ?? new Error('Equipment-check draft purge was aborted'));
  });
}
