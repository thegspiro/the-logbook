import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeEvidenceFile } from '@/types/knowledgeTest';
import { isStationDevice } from '@/utils/stationDevice';
import { NO_FILES_AT_STATIONS } from '@/utils/stationFiles';

export function ReviewEvidence({ attemptId, files }: { attemptId: string; files: KnowledgeEvidenceFile[] }) {
  if (!files.length) return <p className="text-theme-text-muted text-sm">No evidence uploaded.</p>;

  // The server sends no file to a station, so a picture or video would be blank.
  const atStation = isStationDevice();

  return (
    <ul className="space-y-3">
      {files.map((file) => {
        const url = knowledgeTestService.evidenceDownloadUrl(attemptId, file.id);
        return (
          <li key={file.id} className="space-y-2">
            {!atStation && file.content_type.startsWith('image/') && (
              <img
                className="block max-h-80 max-w-full rounded-md"
                src={url}
                loading="lazy"
                alt={`Evidence: ${file.file_name}`}
              />
            )}
            {!atStation && file.content_type.startsWith('video/') && (
              <video
                className="block max-h-80 max-w-full rounded-md"
                src={url}
                controls
                preload="none"
                aria-label={`Evidence video: ${file.file_name}`}
              />
            )}
            {atStation ? (
              <p className="text-sm break-all">
                {file.file_name}. {NO_FILES_AT_STATIONS}
              </p>
            ) : (
              <a href={url} download={file.file_name} className="break-all underline">
                Download {file.file_name}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
