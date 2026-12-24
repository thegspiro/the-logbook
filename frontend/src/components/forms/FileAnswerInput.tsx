/**
 * The file question on every form page: pick or drop one file, or remove it.
 * The value is the JSON text the backend reads (see `fileAnswers.ts`).
 */

import { useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { ANSWER_FILE_ACCEPT, MAX_ANSWER_FILE_SIZE, formatFileSize } from './fileAnswers';

interface FileAnswerInputProps {
  id: string;
  /** Id of the element naming the question. */
  labelledBy: string;
  value: string;
  onChange: (value: string) => void;
  className: string;
  disabled?: boolean;
}

function chosenFile(value: string): { name: string; size: number } | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as { name: string; size: number };
  } catch {
    // Not something this control wrote, so there is no file to show.
    return null;
  }
}

const FileAnswerInput = ({ id, labelledBy, value, onChange, className, disabled = false }: FileAnswerInputProps) => {
  // A refused file is said here: the page validates answers, not the files
  // that never became one.
  const [fileError, setFileError] = useState<string | null>(null);
  const chosen = chosenFile(value);
  const hintId = `${id}-hint`;

  const handleFile = (file: File) => {
    if (file.size > MAX_ANSWER_FILE_SIZE) {
      setFileError(
        `${file.name} is ${formatFileSize(file.size)}. Files can be up to ${formatFileSize(MAX_ANSWER_FILE_SIZE)}.`
      );
      return;
    }
    setFileError(null);
    const reader = new FileReader();
    reader.onload = () => {
      onChange(JSON.stringify({ name: file.name, size: file.size, type: file.type, data: reader.result as string }));
    };
    reader.onerror = () => setFileError(`${file.name} could not be read. Choose it again.`);
    reader.readAsDataURL(file);
  };

  return (
    <div role="group" aria-labelledby={labelledBy}>
      {chosen ? (
        <div className={`${className} flex items-center justify-between py-3`}>
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate text-sm">{chosen.name}</span>
            <span className="text-theme-text-muted shrink-0 text-xs">({formatFileSize(chosen.size)})</span>
          </div>
          {!disabled && (
            <button
              type="button"
              onClick={() => onChange('')}
              className="text-theme-text-muted mobile-touch-target ml-2 flex shrink-0 items-center justify-center hover:text-red-700 dark:hover:text-red-400"
              aria-label={`Remove ${chosen.name}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <label
          htmlFor={id}
          className={`${className} focus-within:ring-theme-focus-ring flex cursor-pointer flex-col items-center justify-center border-dashed py-6 focus-within:ring-2`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files[0];
            if (file && !disabled) handleFile(file);
          }}
        >
          <Upload className="text-theme-text-muted mb-2 h-6 w-6" aria-hidden="true" />
          <span className="text-theme-text-muted text-sm">Click to upload or drag and drop</span>
          <span id={hintId} className="text-theme-text-muted mt-1 text-center text-xs">
            Max file size: {formatFileSize(MAX_ANSWER_FILE_SIZE)}. PDF, Word, Excel, text, CSV or image.
          </span>
          {/* sr-only, not hidden: a hidden input cannot be reached from the keyboard. */}
          <input
            id={id}
            type="file"
            accept={ANSWER_FILE_ACCEPT}
            className="sr-only"
            aria-describedby={hintId}
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              // Cleared so that choosing a refused file again fires a change.
              e.target.value = '';
              if (file) handleFile(file);
            }}
          />
        </label>
      )}
      {fileError && (
        <p className="mt-1 text-xs text-red-700 dark:text-red-400" role="alert">
          {fileError}
        </p>
      )}
    </div>
  );
};

export default FileAnswerInput;
