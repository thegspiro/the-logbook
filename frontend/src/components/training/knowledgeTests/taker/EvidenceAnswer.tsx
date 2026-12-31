import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeEvidenceFile, KnowledgeEvidenceKind } from '@/types/knowledgeTest';
import { keepFileOffStation } from '@/utils/stationFiles';

const fileTypes: Record<KnowledgeEvidenceKind, string> = {
  image: '.jpg,.jpeg,.png,.webp,.heic,.heif',
  video: '.mp4,.webm,.mov',
  document: '.pdf',
};

export function EvidenceAnswer({
  attemptId,
  files,
  kinds,
  max,
  locked,
  disabled,
  upload,
  remove,
}: {
  attemptId: string;
  files: KnowledgeEvidenceFile[];
  kinds: KnowledgeEvidenceKind[];
  max: number;
  locked: boolean;
  disabled: boolean;
  upload: (file: File) => void;
  remove: (id: string) => void;
}) {
  return (
    <div className="space-y-2">
      <EvidenceList
        attemptId={attemptId}
        files={files}
        {...(!locked && { remove })}
        disabled={disabled}
        openable={false}
      />
      {files.length < max && !locked && (
        <label className="block">
          <span className="form-label">Upload evidence</span>
          <input
            type="file"
            className="form-input"
            accept={kinds.map((kind) => fileTypes[kind]).join(',')}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) upload(file);
            }}
          />
          <span className="text-theme-text-muted text-sm">Up to {max} files, 50 MiB each.</span>
        </label>
      )}
    </div>
  );
}

export function EvidenceList({
  attemptId,
  files,
  remove,
  disabled,
  openable = true,
}: {
  attemptId: string;
  files: KnowledgeEvidenceFile[];
  remove?: (id: string) => void;
  disabled?: boolean;
  /** Off during a test, where following the link would leave it. */
  openable?: boolean;
}) {
  if (!files.length) return <p className="text-theme-text-muted text-sm">No files uploaded.</p>;
  return (
    <ul className="space-y-2">
      {files.map((file) => (
        <li key={file.id} className="flex flex-wrap items-center gap-2">
          {openable ? (
            <a
              className="break-all underline"
              href={knowledgeTestService.evidenceDownloadUrl(attemptId, file.id)}
              onClick={keepFileOffStation}
            >
              {file.file_name}
            </a>
          ) : (
            <span className="break-all">{file.file_name}</span>
          )}
          {remove && (
            <button
              type="button"
              className="btn-secondary"
              disabled={disabled}
              aria-label={`Remove ${file.file_name}`}
              onClick={() => remove(file.id)}
            >
              Remove
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
