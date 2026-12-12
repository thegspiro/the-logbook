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
