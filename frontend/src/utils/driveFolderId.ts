/**
 * The Google Drive folder id in what an administrator typed: the id itself,
 * or the folder's address (drive.google.com/drive/folders/<id>), from which
 * the id is taken. Blank becomes null, which clears a stored folder on an
 * update (see Pitfall #1 in CLAUDE.md). Anything else is passed through for
 * the server to accept or refuse.
 */
export const driveFolderId = (value: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const fromAddress = /\/folders\/([A-Za-z0-9_-]+)/.exec(trimmed);
  return fromAddress?.[1] ?? trimmed;
};

// The ids Drive issues; the server checks the same pattern
// (GoogleWorkspaceConfig.sheets_folder_id).
const DRIVE_ID = /^[A-Za-z0-9_-]{8,128}$/;

/** Whether *value* can be a Drive folder id the server will accept. */
export const isDriveFolderId = (value: string): boolean => DRIVE_ID.test(value);
