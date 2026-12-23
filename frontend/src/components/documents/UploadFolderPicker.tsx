/**
 * The folder an upload is filed in: every folder the member may write to, by
 * its full path, with a search once the list is long.
 *
 * It used to offer General Documents, the folder on screen and one page of its
 * subfolders, which left out most of the library and included folders the
 * server then refused (DOC2-15).
 */

import React, { useCallback, useEffect, useId, useState } from 'react';
import { documentsService } from '../../services/api';
import type { UploadFolderOption } from '../../services/api';
import type { FormFieldControlProps } from '../ux/FormField';

interface UploadFolderPickerProps {
  field: FormFieldControlProps;
  /** A folder id, '' for General Documents, or NO_UPLOAD_FOLDER. */
  value: string;
  onChange: (folderId: string) => void;
  /** The folder the page is showing, marked in the list. */
  currentFolder: { id: string; name: string } | null;
  /** Called when the folder on screen cannot be uploaded into. */
  onUnavailable: () => void;
}

const SEARCH_FROM = 12;

/** The value while no folder is chosen, kept apart from '' (General Documents)
 * so an upload is never filed there without the member choosing it. */
export const NO_UPLOAD_FOLDER = 'none-chosen';

const RESTRICTION: Partial<Record<UploadFolderOption['visibility'], string>> = {
  leadership: 'document managers only',
  owner: 'only its owner',
};

export const UploadFolderPicker: React.FC<UploadFolderPickerProps> = ({
  field,
  value,
  onChange,
  currentFolder,
  onUnavailable,
}) => {
  const [options, setOptions] = useState<UploadFolderOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const hintId = useId();
  const currentId = currentFolder?.id;

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setOptions(await documentsService.getUploadFolders());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const generalId = options?.find((o) => o.is_default)?.id;
  // The folder on screen was chosen before it was known whether it takes
  // uploads. One that does not, such as a History folder, is dropped here
  // rather than refused after the file is sent, and the member chooses another.
  const unchosen = value === NO_UPLOAD_FOLDER;
  const unavailable = options !== null && value !== '' && !unchosen && !options.some((o) => o.id === value);
  useEffect(() => {
    if (unavailable) onUnavailable();
  }, [unavailable, onUnavailable]);

  const label = (option: UploadFolderOption): string => {
    const notes = [RESTRICTION[option.visibility], option.id === currentId ? 'current' : undefined].filter(Boolean);
    return notes.length > 0 ? `${option.path} (${notes.join(', ')})` : option.path;
  };

  const listed = (options ?? []).filter((o) => !o.is_default);
  const term = search.trim().toLowerCase();
  const shown = listed.filter((o) => !term || o.path.toLowerCase().includes(term) || o.id === value);

  return (
    <div className="space-y-2">
      {listed.length >= SEARCH_FROM && (
        <input
          type="search"
          aria-label="Search folders"
          aria-describedby={hintId}
          placeholder="Search folders…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="form-input"
        />
      )}
      <select
        {...field}
        value={value === generalId ? '' : value}
        onChange={(e) => onChange(e.target.value)}
        className="form-input"
      >
        {unchosen && (
          <option value={NO_UPLOAD_FOLDER} disabled>
            Choose a folder…
          </option>
        )}
        {/* The server files an upload with no folder into General Documents. */}
        <option value="">General Documents (default)</option>
        {options === null && currentFolder && <option value={currentFolder.id}>{currentFolder.name} (current)</option>}
        {shown.map((option) => (
          <option key={option.id} value={option.id}>
            {label(option)}
          </option>
        ))}
      </select>
      {unchosen && currentFolder && (
        <p role="status" className="text-theme-text-secondary text-sm">
          {`${currentFolder.name} does not take uploads. Choose another folder.`}
        </p>
      )}
      <p id={hintId} role="status" className="text-theme-text-muted text-xs">
        {term && `${shown.length} of ${listed.length} folders match.`}
      </p>
      {failed && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-red-800 dark:text-red-300">Your other folders could not be loaded.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
};
