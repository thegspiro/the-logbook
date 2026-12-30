import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeEvidenceFile } from '@/types/knowledgeTest';

export function ReviewEvidence({ attemptId, files }: { attemptId: string; files: KnowledgeEvidenceFile[] }) {
  if (!files.length) return <p className="text-theme-text-muted text-sm">No evidence uploaded.</p>;

  return (
    <ul className="space-y-3">
      {files.map((file) => {
        const url = knowledgeTestService.evidenceDownloadUrl(attemptId, file.id);
        return (
          <li key={file.id} className="space-y-2">
            {file.content_type.startsWith('image/') && (
              <img
                className="block max-h-80 max-w-full rounded-md"
                src={url}
                loading="lazy"
                alt={`Evidence: ${file.file_name}`}
              />
            )}
            {file.content_type.startsWith('video/') && (
              <video
                className="block max-h-80 max-w-full rounded-md"
                src={url}
                controls
                preload="none"
                aria-label={`Evidence video: ${file.file_name}`}
              />
            )}
            <a href={url} download={file.file_name} className="break-all underline">
              Download {file.file_name}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
