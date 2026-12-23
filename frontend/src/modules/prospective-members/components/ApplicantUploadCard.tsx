/**
 * The documents an applicant can send from their public status page.
 *
 * One button for each document the department asks the applicant for. The
 * server decides which those are and which it already has, and nothing sent
 * can be opened or taken back from here: the link is the only credential, and
 * anyone who is forwarded it sees this page.
 */

import React, { useRef, useState } from 'react';
import { Check, FileUp, Loader2, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { publicStatusService } from '../services/api';
import type { CurrentStageAction } from '../types';
import { APPLICANT_UPLOAD_LIMITS } from '../types';
import { getErrorMessage } from '../../../utils/errorHandling';

interface ApplicantUploadCardProps {
  action: CurrentStageAction;
  token: string;
  /** Re-read the page once a document is in: the stage may have moved on. */
  onReceived: () => Promise<void>;
}

const ApplicantUploadCard: React.FC<ApplicantUploadCardProps> = ({ action, token, onReceived }) => {
  const [uploading, setUploading] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The picker's change event comes long after the press that chose a document.
  const pendingRef = useRef('');

  const choose = (name: string) => {
    pendingRef.current = name;
    inputRef.current?.click();
  };

  const send = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so that choosing the same file again still fires a change.
    event.target.value = '';
    const name = pendingRef.current;
    if (!file || !name) return;
    if (file.size > APPLICANT_UPLOAD_LIMITS.maxSizeBytes) {
      toast.error(`${file.name} is too large. Files can be up to ${APPLICANT_UPLOAD_LIMITS.maxSizeLabel}.`);
      return;
    }
    setUploading(name);
    try {
      const { message } = await publicStatusService.uploadDocument(token, action.stage_id ?? '', name, file);
      toast.success(message);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The file could not be sent. Try again, or contact the department.'));
      setUploading(null);
      return;
    }
    try {
      await onReceived();
    } catch {
      // The document is in; only this page is out of date.
      toast.error('Reload this page to see your latest progress.');
    } finally {
      setUploading(null);
    }
  };

  return (
    <div className="flex items-start gap-3">
      <FileUp className="h-6 w-6 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h2 className="text-theme-text-primary text-sm font-medium">{action.label}</h2>
        {action.message && <p className="text-theme-text-muted mt-0.5 text-xs">{action.message}</p>}
        <ul className="mt-3 space-y-2">
          {(action.documents ?? []).map(({ name, received }) => (
            <li
              key={name}
              className="bg-theme-surface-secondary flex items-center justify-between gap-3 rounded-lg px-3 py-2"
            >
              <span className="text-theme-text-primary min-w-0 text-sm break-words">{name}</span>
              {received ? (
                <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-green-800 dark:text-green-400">
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Received
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => choose(name)}
                  disabled={uploading !== null}
                  aria-label={`Upload your ${name}`}
                  className="btn-primary mobile-touch-target inline-flex shrink-0 items-center gap-1.5 text-sm font-medium"
                >
                  {uploading === name ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="h-4 w-4" aria-hidden="true" />
                  )}
                  {uploading === name ? 'Sending' : 'Upload'}
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="text-theme-text-muted mt-2 text-xs">
          PDF, JPEG, PNG or HEIC, up to {APPLICANT_UPLOAD_LIMITS.maxSizeLabel} each. Contact the department to replace a
          document they have received.
        </p>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept={APPLICANT_UPLOAD_LIMITS.allowedExtensions.join(',')}
          aria-label="Choose a document to upload"
          onChange={(e) => {
            void send(e);
          }}
        />
      </div>
    </div>
  );
};

export default ApplicantUploadCard;
