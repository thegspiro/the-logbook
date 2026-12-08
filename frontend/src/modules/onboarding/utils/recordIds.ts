/**
 * Give each saved draft row the record id the server returned for it.
 *
 * The stations and apparatus saves return the created ids in the order the
 * rows were sent. If the counts differ (the server skipped a row) the ids
 * cannot be paired safely, so the rows are returned without any: a wrong id
 * would make the next save replace the wrong station or unit.
 */
export const withRecordIds = <T extends { recordId?: string | undefined }>(
  rows: T[],
  recordIds: readonly string[] | null | undefined
): T[] => {
  if (!recordIds || recordIds.length !== rows.length) {
    return rows.map((row) => ({ ...row, recordId: undefined }));
  }
  return rows.map((row, index) => ({ ...row, recordId: recordIds[index] }));
};
