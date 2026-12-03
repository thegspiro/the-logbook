/**
 * File Dropzone Component (#34)
 *
 * Drag-and-drop file upload zone with thumbnail preview,
 * progress indication, and file size display.
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Upload, X, File as FileIcon, Image } from 'lucide-react';

interface FileDropzoneProps {
  onFilesSelected: (files: File[]) => void;
  accept?: string;
  /**
   * Refuse a dropped file that does not match `accept` (the default). A caller
   * that shows the whole selection with its own reasons, as the waiver
   * document field does, turns this off so the file reaches it.
   */
  enforceAccept?: boolean;
  multiple?: boolean;
  maxSizeMB?: number;
  label?: string;
  className?: string;
}

/**
 * Whether a file matches an `accept` list ("image/*", "application/pdf",
 * ".csv"). The browser applies `accept` only in the file picker, never to a
 * drop, so a dropped file has to be checked here.
 */
const fileMatchesAccept = (file: File, accept: string): boolean => {
  const patterns = accept
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (patterns.length === 0 || patterns.includes('*') || patterns.includes('*/*')) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || '').toLowerCase();
  return patterns.some((pattern) => {
    if (pattern.startsWith('.')) return name.endsWith(pattern);
    if (pattern.endsWith('/*')) return type.startsWith(pattern.slice(0, -1));
    return type === pattern;
  });
};

interface FilePreview {
  file: File;
  preview?: string | undefined;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  onFilesSelected,
  accept = '*',
  enforceAccept = true,
  multiple = false,
  maxSizeMB = 10,
  label = 'Drop files here or click to browse',
  className = '',
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [files, setFiles] = useState<FilePreview[]>([]);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Object URLs live until revoked, for the life of the tab. The list on
  // screen is mirrored here so the unmount cleanup sees the latest files.
  const filesRef = useRef<FilePreview[]>([]);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);
  useEffect(
    () => () => {
      filesRef.current.forEach((f) => {
        if (f.preview) URL.revokeObjectURL(f.preview);
      });
    },
    []
  );

  const validateAndAddFiles = useCallback(
    (newFiles: FileList | File[]) => {
      setError(null);
      const validFiles: FilePreview[] = [];

      // A single-file zone keeps one file. Its consumers take `[file]`, so the
      // others in a multi-file drop were listed and then silently dropped.
      const candidates = Array.from(newFiles);
      const incoming = multiple ? candidates : candidates.slice(0, 1);
      if (!multiple && candidates.length > 1) {
        setError('Only one file can be added here; the first was kept.');
      }

      incoming.forEach((file) => {
        if (enforceAccept && !fileMatchesAccept(file, accept)) {
          setError(`${file.name} is not a file type this accepts`);
          return;
        }
        if (file.size > maxSizeMB * 1024 * 1024) {
          setError(`${file.name} exceeds ${maxSizeMB}MB limit`);
          return;
        }

        const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;

        validFiles.push({ file, preview });
      });

      if (validFiles.length > 0) {
        if (!multiple) {
          // The new file replaces the old one, whose preview nothing shows now.
          files.forEach((f) => {
            if (f.preview) URL.revokeObjectURL(f.preview);
          });
        }
        const updated = multiple ? [...files, ...validFiles] : validFiles;
        setFiles(updated);
        onFilesSelected(updated.map((f) => f.file));
      }
    },
    [accept, enforceAccept, files, maxSizeMB, multiple, onFilesSelected]
  );

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) {
      validateAndAddFiles(e.dataTransfer.files);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndAddFiles(e.target.files);
    }
    // Cleared so the same file can be chosen again (after removing it, or
    // after a failed upload): an unchanged value fires no change event.
    e.target.value = '';
  };

  const removeFile = (index: number) => {
    const updated = files.filter((_, i) => i !== index);
    // Revoke object URLs to avoid memory leaks
    if (files[index]?.preview) URL.revokeObjectURL(files[index].preview);
    setFiles(updated);
    onFilesSelected(updated.map((f) => f.file));
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  };

  return (
    <div className={className}>
      {/* Drop zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`relative cursor-pointer rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
          isDragging ? 'drop-surface-active' : 'border-theme-surface-border hover:border-theme-text-muted'
        }`}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        // Named by its contents, not aria-label: an aria-label of the first
        // line left the size limit out of the name while it was on screen,
        // which axe's label-content-name-mismatch fails, and a voice-control
        // user saying what they see would not match it.
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          onChange={handleInputChange}
          className="hidden"
          aria-hidden="true"
          data-testid="file-dropzone-input"
        />
        <Upload className="text-theme-text-muted mx-auto mb-2 h-8 w-8" aria-hidden="true" />
        <p className="text-theme-text-secondary text-sm">{label}</p>
        <p className="text-theme-text-muted mt-1 text-xs">Max {maxSizeMB}MB per file</p>
      </div>

      {/* Error — announced: it appears after a drop or a file pick, with focus
          elsewhere, so a screen-reader user would otherwise never hear why
          the file was not added. */}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {/* File previews */}
      {files.length > 0 && (
        <div className="mt-3 space-y-2">
          {files.map((fp, index) => (
            <div key={index} className="bg-theme-surface-secondary flex items-center gap-3 rounded-lg p-2">
              {fp.preview ? (
                <img
                  src={fp.preview}
                  alt={`Preview of ${fp.file.name}`}
                  className="h-10 w-10 rounded-sm object-cover"
                />
              ) : (
                <div className="bg-theme-surface-hover flex h-10 w-10 items-center justify-center rounded-sm">
                  {fp.file.type.startsWith('image/') ? (
                    <Image className="text-theme-text-muted h-5 w-5" />
                  ) : (
                    <FileIcon className="text-theme-text-muted h-5 w-5" />
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-theme-text-primary truncate text-sm">{fp.file.name}</p>
                <p className="text-theme-text-muted text-xs">{formatSize(fp.file.size)}</p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removeFile(index);
                }}
                className="text-theme-text-muted touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center p-1 transition-colors hover:text-red-500"
                aria-label={`Remove ${fp.file.name}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
