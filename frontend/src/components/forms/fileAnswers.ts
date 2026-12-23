/**
 * Files and signatures given as form answers.
 *
 * A form sends a file as JSON text holding its data URL, and a signature as a
 * PNG data URL. The backend files each as a document and stores a link to it
 * as the answer (`app/services/form_files.py`), which is what a submission
 * carries back.
 */

import { FieldType } from '../../constants/enums';

/** The stored form of a file or signature answer. */
export interface StoredFileAnswer {
  document_id: string;
  file_name: string;
  file_size: number;
  file_type: string;
}

/** Mirrors `FORM_FILE_RULES.max_bytes`. */
export const MAX_ANSWER_FILE_SIZE = 10 * 1024 * 1024;

/** Mirrors `FORM_FILE_RULES.allowed_types`; the server checks the contents. */
export const ANSWER_FILE_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif';

export function isFileFieldType(fieldType: string): boolean {
  return fieldType === FieldType.FILE || fieldType === FieldType.SIGNATURE;
}

export function asStoredFile(value: unknown): StoredFileAnswer | null {
  if (typeof value !== 'object' || value === null) return null;
  const answer = value as Partial<StoredFileAnswer>;
  return typeof answer.document_id === 'string' && typeof answer.file_name === 'string'
    ? (answer as StoredFileAnswer)
    : null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
