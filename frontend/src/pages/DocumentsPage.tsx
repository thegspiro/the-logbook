import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router';
import { DialogPanel } from '../components/ux/DialogPanel';
import { FormField } from '../components/ux/FormField';
import { useDiscardGuard } from '../hooks/useDiscardGuard';
import { mapServerFieldErrors, type ServerFieldSpec } from '../utils/serverFieldErrors';
import { Breadcrumbs, type BreadcrumbItem } from '../components/ux/Breadcrumbs';
import { Pagination } from '../components/ux/Pagination';
import {
  FileText,
  FolderOpen,
  Search,
  Folder,
  Grid,
  List,
  X,
  AlertCircle,
  Loader2,
  Trash2,
  File,
  ArrowLeft,
  Upload,
  Download,
  Lock,
  Settings,
} from 'lucide-react';
import {
  documentsService,
  type DocumentFolder as DocFolder,
  type DocumentRecord,
  type DocumentsSummary,
} from '../services/api';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';
import { useAuthStore } from '../stores/authStore';
import { useTimezone } from '../hooks/useTimezone';
import { formatDate } from '../utils/dateFormatting';
import { asArray } from '../utils/asArray';
import { NO_UPLOAD_FOLDER, UploadFolderPicker } from '../components/documents/UploadFolderPicker';
import { folderColorClass } from '../components/documents/folderColor';
import { FolderManageDialog } from '../components/documents/FolderManageDialog';
import { AdminOnlyFoldersNotice } from '../components/documents/AdminOnlyFoldersNotice';
import { DocumentCorrectionNotice } from '../components/documents/DocumentCorrectionNotice';
import { DocumentPreview } from '../components/documents/DocumentPreview';
import { PublishedMinutesAttachments } from '../components/documents/PublishedMinutesAttachments';
import { FolderAccessFields } from '../components/documents/FolderAccessFields';
import {
  ADMIN_ONLY_CONFIRMATION,
  EMPTY_FOLDER_ACCESS,
  folderAccessCreatePayload,
  folderAccessIncomplete,
  isAdminOnlyRefusal,
} from '../components/documents/folderAccess';
import { useConfirm } from '../contexts/ConfirmContext';
import { getActionFailureMessage, getLoadFailureMessage, toAppError } from '../utils/errorHandling';
import { useFieldErrors, type FieldErrors, type FieldSpecs } from '../hooks/useFieldErrors';
import { fileTypeLabel } from '../utils/fileTypeLabel';
import { saveFile } from '../utils/fileDownload';
import { StatGrid } from '@/components/ux/StatGrid';

type ViewMode = 'grid' | 'list';

// Pseudo folder id selecting every document the caller can see across every
// folder they can open. (It once also surfaced documents with no folder at
// all; uploads and moves now always file into a folder, General Documents by
// default.)
const ALL_DOCUMENTS = '__all__';
// A document catalogued in History: History keeps its catalogue, the copy
// members read and its change history, so it is changed there and the server
// refuses a rename, move or delete from here.
const HISTORY_DOCUMENT_SOURCE = 'history_document';
const DOCUMENTS_PAGE_SIZE = 50;
// Folders are cards in a three-column grid, so a page is sized to fill whole
// rows at every breakpoint (1, 2 and 3 across) rather than leave a ragged tail.
const FOLDER_PAGE_SIZE = 12;
const SEARCH_DEBOUNCE_MS = 300;

/** DocumentFolderCreate.name max_length (forms review F-2). */
const FOLDER_NAME_MAX_LENGTH = 255;
type CreateFolderField = 'name' | 'description';
const CREATE_FOLDER_FIELDS: FieldSpecs<CreateFolderField> = {
  name: { id: 'folder-name', label: 'Folder Name' },
  description: { id: 'folder-description', label: 'Description' },
};

/**
 * How a restricted folder is described to the people who file into it. The
 * server enforces these (`_folder_admits_user`); the label only says so, so a
 * secretary can tell a members' folder from a leadership-only one before
 * uploading a departure clearance into it (W53-3).
 */
const RESTRICTED_FOLDER_LABEL: Record<string, string> = {
  leadership: 'Document managers only',
  owner: 'Only its owner',
};

/**
 * The restrictions a folder card names. Positions and a required permission
 * apply together, so a folder with both says both.
 */
const folderRestriction = (folder: DocFolder): string | null => {
  const who =
    (folder.visibility && RESTRICTED_FOLDER_LABEL[folder.visibility]) ||
    (folder.allowed_roles?.length ? 'Specific positions only' : '');
  const permission = folder.required_permissions?.length ? 'Needs a permission' : '';
  return [who, permission].filter(Boolean).join(' · ') || null;
};

/** What the upload endpoint and the folder schemas accept. */
const DOCUMENT_NAME_MAX_LENGTH = 255;
const DESCRIPTION_MAX_LENGTH = 2000;
type UploadField = 'file' | 'name' | 'description' | 'folder';
const UPLOAD_FIELDS: Record<UploadField, ServerFieldSpec> = {
  file: { label: 'File' },
  name: { label: 'Document name' },
  description: { label: 'Description' },
  folder: { label: 'Folder', api: 'folder_id' },
};

const DocumentsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const { checkPermission } = useAuthStore();
  const canManage = checkPermission('documents.manage');
  // Only a full administrator can open a folder the notice lists (decision 30).
  const isFullAdmin = checkPermission('*');
  const tz = useTimezone();

  // Data state
  const [folders, setFolders] = useState<DocFolder[]>([]);
  const [folderTotal, setFolderTotal] = useState(0);
  const [folderSkip, setFolderSkip] = useState(0);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentsTotal, setDocumentsTotal] = useState(0);
  const [summary, setSummary] = useState<DocumentsSummary | null>(null);

  // Loading / error state
  const [foldersLoading, setFoldersLoading] = useState(true);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [moreDocumentsLoading, setMoreDocumentsLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [foldersError, setFoldersError] = useState<string | null>(null);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  // Apart from the one above: the documents already listed stay on the screen.
  const [moreDocumentsError, setMoreDocumentsError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState(false);

  // UI state
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [folderPath, setFolderPath] = useState<DocFolder[]>([]);
  const [showAllDocuments, setShowAllDocuments] = useState(false);
  const requestGeneration = useRef(0);
  const levelGeneration = useRef(0);

  // Modal state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [previewDocument, setPreviewDocument] = useState<DocumentRecord | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  // Shown in the dialog: the page banner sits under its scrim (DOC2-9).
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [managedFolder, setManagedFolder] = useState<DocFolder | null>(null);
  const [adminOnlyRefresh, setAdminOnlyRefresh] = useState(0);

  // Form state
  const [folderForm, setFolderForm] = useState({ name: '', description: '' });
  const [folderAccess, setFolderAccess] = useState(EMPTY_FOLDER_ACCESS);
  const createFolderErrors = useFieldErrors(CREATE_FOLDER_FIELDS);
  const clearCreateFolderErrors = createFolderErrors.clear;
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<Partial<Record<UploadField, string | undefined>>>({});
  const [uploadInitialFolder, setUploadInitialFolder] = useState('');
  const [uploadForm, setUploadForm] = useState({
    name: '',
    description: '',
    folder: '',
    file: null as File | null,
  });

  // -------------------------------------------------------
  // Data fetching
  // -------------------------------------------------------

  const currentFolder = folderPath[folderPath.length - 1];
  const selectedFolder = showAllDocuments ? ALL_DOCUMENTS : currentFolder?.id;

  // Bumped after an upload or delete. The effects then reload whatever folder
  // and search are current when the change finishes: calling the loaders with
  // the values captured when the handler started put the first folder's
  // contents under the second's heading if the user moved on meanwhile.
  const [listsReload, setListsReload] = useState(0);

  // 'gone' only for a 403 or 404: the level effect leaves a folder that is
  // gone, and a network blip or a 503 must not eject the user under a message
  // saying the folder may have been deleted.
  const fetchFolders = useCallback(
    async (parentId: string | undefined, generation: number, skip = 0): Promise<'ok' | 'stale' | 'gone' | 'failed'> => {
      setFoldersLoading(true);
      setFoldersError(null);
      try {
        const response = await documentsService.getFolders({
          ...(parentId ? { parent_id: parentId } : {}),
          skip,
          limit: FOLDER_PAGE_SIZE,
        });
        // Envelope responses put the array a level down, where the service's
        // asArray guard does not reach — and `folders` is mapped and measured
        // without checking, so an envelope missing the key crashes the page.
        if (generation !== levelGeneration.current) return 'stale';
        const page = asArray(response.folders);
        // A page past the end comes back empty (its last folder deleted or
        // moved), and the pager hides once the level fits on one page — which
        // left "No folders yet" with no way back. Step to the last page that has
        // folders; the level effect fetches it (DOC2-10).
        if (page.length === 0 && skip > 0 && response.total > 0) {
          setFolderSkip(Math.floor((response.total - 1) / FOLDER_PAGE_SIZE) * FOLDER_PAGE_SIZE);
          return 'ok';
        }
        setFolders(page);
        // The server's count, not the page length: the page is capped at
        // FOLDER_PAGE_SIZE, so measuring it here would report a full page as the
        // whole level and hide every folder past the first page.
        setFolderTotal(response.total);
        return 'ok';
      } catch (err: unknown) {
        if (generation === levelGeneration.current) {
          setFoldersError(getLoadFailureMessage(err, 'folders'));
        }
        const status = toAppError(err).status;
        return status === 403 || status === 404 ? 'gone' : 'failed';
      } finally {
        if (generation === levelGeneration.current) setFoldersLoading(false);
      }
    },
    []
  );

  const fetchSummary = useCallback(async () => {
    try {
      const data = await documentsService.getSummary();
      setSummary(data);
      setSummaryError(false);
    } catch {
      setSummaryError(true);
    }
  }, []);

  const fetchDocuments = useCallback(async (folderId: string, search: string, skip = 0, append = false) => {
    const generation = ++requestGeneration.current;
    setMoreDocumentsError(null);
    if (append) {
      setMoreDocumentsLoading(true);
    } else {
      setDocumentsLoading(true);
      setDocumentsError(null);
    }
    try {
      const response = await documentsService.getDocuments({
        ...(folderId === ALL_DOCUMENTS ? {} : { folder_id: folderId }),
        skip,
        limit: DOCUMENTS_PAGE_SIZE,
        ...(search ? { search } : {}),
      });
      if (generation !== requestGeneration.current) return;
      const nextDocuments = asArray(response.documents);
      setDocuments((current) => (append ? [...current, ...nextDocuments] : nextDocuments));
      setDocumentsTotal(response.total);
    } catch (err: unknown) {
      if (generation === requestGeneration.current) {
        if (append) {
          setMoreDocumentsError(getLoadFailureMessage(err, 'more documents'));
        } else {
          setDocuments([]);
          setDocumentsError(getLoadFailureMessage(err, 'documents'));
        }
      }
    } finally {
      if (generation === requestGeneration.current) {
        setDocumentsLoading(false);
        setMoreDocumentsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);

  useEffect(() => {
    if (showAllDocuments) return;
    const generation = ++levelGeneration.current;
    const loadFolders = async () => {
      const outcome = await fetchFolders(currentFolder?.id, generation, folderSkip);
      if (outcome === 'gone' && generation === levelGeneration.current && currentFolder) {
        setError(
          `Unable to open “${currentFolder.name}”. It may have been deleted, or you no longer have access. You're back in the folder above it.`
        );
        setFolderPath((path) => path.slice(0, -1));
        setFolderSkip(0);
      }
    };
    void loadFolders();
    return () => {
      levelGeneration.current += 1;
    };
  }, [currentFolder, folderSkip, showAllDocuments, fetchFolders, listsReload]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  // A folder or server-side search change always starts again at the first page.
  useEffect(() => {
    if (selectedFolder) {
      setDocuments([]);
      setDocumentsTotal(0);
      void fetchDocuments(selectedFolder, debouncedSearch);
    } else {
      requestGeneration.current += 1;
      setDocuments([]);
      setDocumentsTotal(0);
      setDocumentsLoading(false);
      setMoreDocumentsLoading(false);
    }
  }, [selectedFolder, debouncedSearch, fetchDocuments, listsReload]);

  // -------------------------------------------------------
  // Handlers
  // -------------------------------------------------------

  const { setErrors: setCreateFolderFieldErrors, setFormError: setCreateFolderFormError } = createFolderErrors;
  const { focusFirst: focusFirstCreateFolderError, setFromApiError: setCreateFolderApiError } = createFolderErrors;
  const handleCreateFolder = useCallback(async () => {
    // Checked here rather than by greying out Create Folder, which told a
    // member nothing about why it would not press (forms review F-3).
    const problems: FieldErrors<CreateFolderField> = {};
    if (!folderForm.name.trim()) problems.name = 'Enter a name for the folder.';
    setCreateFolderFieldErrors(problems);
    // The positions list says "Choose at least one position" beside itself;
    // this repeats it where the press happened.
    setCreateFolderFormError(
      folderAccessIncomplete(folderAccess) ? 'Choose at least one position who can open the folder.' : null
    );
    if (Object.keys(problems).length > 0 || folderAccessIncomplete(folderAccess)) {
      focusFirstCreateFolderError(problems);
      return;
    }
    setActionLoading(true);
    const payload = {
      name: folderForm.name.trim(),
      ...(folderForm.description.trim() ? { description: folderForm.description.trim() } : {}),
      ...(currentFolder ? { parent_id: currentFolder.id } : {}),
      ...folderAccessCreatePayload(folderAccess),
    };
    try {
      try {
        await documentsService.createFolder(payload);
      } catch (err: unknown) {
        if (!isAdminOnlyRefusal(err)) throw err;
        if (!(await confirm(ADMIN_ONLY_CONFIRMATION))) return;
        await documentsService.createFolder({ ...payload, confirm_admin_only: true });
      }
      setShowCreateFolder(false);
      setFolderForm({ name: '', description: '' });
      setFolderAccess(EMPTY_FOLDER_ACCESS);
      await fetchFolders(currentFolder?.id, ++levelGeneration.current, folderSkip);
      await fetchSummary();
    } catch (err: unknown) {
      // Shown in the dialog, not behind it: the server's reason (an unknown
      // position, settings that would shut you out) is what to fix. A
      // refusal naming the folder's name or description lands on that field.
      if (toAppError(err).status === 422) {
        focusFirstCreateFolderError(setCreateFolderApiError(err, 'Could not create the folder.'));
      } else {
        clearCreateFolderErrors();
        setCreateFolderFormError(getActionFailureMessage(err, 'create the folder'));
      }
    } finally {
      setActionLoading(false);
    }
  }, [
    folderForm,
    folderAccess,
    currentFolder,
    folderSkip,
    fetchFolders,
    fetchSummary,
    confirm,
    setCreateFolderFieldErrors,
    setCreateFolderFormError,
    focusFirstCreateFolderError,
    setCreateFolderApiError,
    clearCreateFolderErrors,
  ]);

  const handleUploadDocument = useCallback(async () => {
    if (!uploadForm.file) {
      setUploadErrors({ file: 'Choose the file to upload.' });
      document.getElementById('file-upload')?.focus();
      return;
    }
    if (uploadForm.folder === NO_UPLOAD_FOLDER) {
      setUploadErrors({ folder: 'Choose the folder to file this in.' });
      document.getElementById('upload-folder')?.focus();
      return;
    }
    setActionLoading(true);
    setUploadError(null);
    setUploadErrors({});
    try {
      const formData = new FormData();
      formData.append('file', uploadForm.file);
      if (uploadForm.name.trim()) {
        formData.append('name', uploadForm.name.trim());
      }
      if (uploadForm.description.trim()) {
        formData.append('description', uploadForm.description.trim());
      }
      if (uploadForm.folder) {
        formData.append('folder_id', uploadForm.folder);
      }
      await documentsService.uploadDocument(formData);
      setShowUploadModal(false);
      setUploadForm({
        name: '',
        description: '',
        folder: currentFolder?.id ?? '',
        file: null,
      });
      setListsReload((n) => n + 1);
      await fetchSummary();
    } catch (err: unknown) {
      // Shown in the dialog, on the field it concerns where the server names
      // one, rather than on the page behind the dialog.
      const mapped = mapServerFieldErrors(err, UPLOAD_FIELDS);
      if (mapped && Object.keys(mapped.fieldErrors).length > 0 && mapped.unmatched.length === 0) {
        setUploadErrors(mapped.fieldErrors);
      } else {
        setUploadError(getActionFailureMessage(err, 'upload the document'));
      }
    } finally {
      setActionLoading(false);
    }
  }, [uploadForm, currentFolder, fetchSummary]);

  const deleteTarget = deleteConfirm ? documents.find((doc) => doc.id === deleteConfirm) : undefined;
  const closeDeleteDialog = () => {
    setDeleteConfirm(null);
    setDeleteError(null);
  };

  const handleDeleteDocument = useCallback(
    async (documentId: string) => {
      setActionLoading(true);
      setDeleteError(null);
      try {
        await documentsService.deleteDocument(documentId);
        setDeleteConfirm(null);
        setListsReload((n) => n + 1);
        await fetchSummary();
      } catch (err: unknown) {
        setDeleteError(getActionFailureMessage(err, 'delete the document'));
      } finally {
        setActionLoading(false);
      }
    },
    [fetchSummary]
  );

  const handleDownloadDocument = useCallback(async (doc: DocumentRecord) => {
    setError(null);
    try {
      // The server's Content-Disposition name wins; these are only the fallback.
      saveFile(await documentsService.downloadDocument(doc.id, doc.file_name || doc.name));
    } catch (err: unknown) {
      setError(getActionFailureMessage(err, 'download the document'));
    }
  }, []);

  const renderDocumentName = (doc: DocumentRecord) =>
    doc.has_file && doc.file_type === 'text/html' ? (
      <button
        type="button"
        onClick={() => setPreviewDocument(doc)}
        className="inline text-left wrap-anywhere underline underline-offset-2 hover:text-amber-700 dark:hover:text-amber-400"
      >
        {doc.name}
      </button>
    ) : (
      doc.name
    );

  const handleFolderSelect = useCallback((folder: DocFolder) => {
    requestGeneration.current += 1;
    setFolderPath((path) => [...path, folder]);
    // Each level pages independently, so entering one starts at its first
    // page. React batches this with the path change, so the level effect
    // still runs once rather than fetching the old level's page first.
    setFolderSkip(0);
    setShowAllDocuments(false);
    setError(null);
  }, []);

  const handleClearFolder = useCallback(() => {
    requestGeneration.current += 1;
    setFolderPath([]);
    setFolderSkip(0);
    setShowAllDocuments(false);
    setDocuments([]);
    setError(null);
  }, []);

  const handleLoadMore = useCallback(() => {
    if (selectedFolder && !moreDocumentsLoading && documents.length < documentsTotal) {
      void fetchDocuments(selectedFolder, debouncedSearch, documents.length, true);
    }
  }, [selectedFolder, moreDocumentsLoading, documents.length, documentsTotal, debouncedSearch, fetchDocuments]);

  const handleOpenUploadModal = useCallback(() => {
    const currentFolderId = currentFolder?.id ?? '';
    setUploadForm({
      name: '',
      description: '',
      folder: currentFolderId,
      file: null,
    });
    setUploadInitialFolder(currentFolderId);
    setUploadError(null);
    setUploadErrors({});
    setShowUploadModal(true);
  }, [currentFolder]);

  /** Not a change the member made, so it does not count as one on close. */
  const requireFolderChoice = useCallback(() => {
    setUploadForm((prev) => ({ ...prev, folder: NO_UPLOAD_FOLDER }));
    setUploadInitialFolder(NO_UPLOAD_FOLDER);
  }, []);

  // Escape, the X and Cancel ask before a dialog with changes is discarded
  // (forms review F-6). A discarded folder leaves nothing behind for the next
  // time the dialog opens.
  const closeCreateFolder = () => {
    setShowCreateFolder(false);
    setFolderForm({ name: '', description: '' });
    clearCreateFolderErrors();
  };
  const requestCloseCreateFolder = useDiscardGuard({
    isDirty:
      showCreateFolder &&
      (folderForm.name !== '' ||
        folderForm.description !== '' ||
        JSON.stringify(folderAccess) !== JSON.stringify(EMPTY_FOLDER_ACCESS)),
    onClose: closeCreateFolder,
  });
  const requestCloseUpload = useDiscardGuard({
    isDirty:
      showUploadModal &&
      (uploadForm.file !== null ||
        uploadForm.name !== '' ||
        uploadForm.description !== '' ||
        uploadForm.folder !== uploadInitialFolder),
    onClose: () => setShowUploadModal(false),
  });
  // Held open while the upload runs, as the delete dialog is: closing it did
  // not stop the request, so the file still landed after the user had
  // discarded it.
  const uploadInFlight = showUploadModal && actionLoading;

  const breadcrumbItems: BreadcrumbItem[] = [
    {
      label: 'Root',
      ...((currentFolder || showAllDocuments) && { onClick: handleClearFolder, ariaLabel: 'Go to root folders' }),
    },
    ...(showAllDocuments
      ? [{ label: 'All Documents' }]
      : folderPath.map((folder, index) => ({
          label: folder.name,
          ...(index < folderPath.length - 1 && {
            onClick: () => {
              setFolderPath((path) => path.slice(0, index + 1));
              setFolderSkip(0);
            },
            ariaLabel: `Go to folder ${folder.name}`,
          }),
        }))),
  ];

  // -------------------------------------------------------
  // Derived state
  // -------------------------------------------------------

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // -------------------------------------------------------
  // Render
  // -------------------------------------------------------

  // The header is drawn while the folders load: a full-screen centred spinner
  // was replaced wholesale, and the page landed ~400px above where its box had
  // been.
  const pageHeader = (
    <div className="page-header mb-8 gap-3 sm:items-center">
      <div className="page-header-title flex items-center space-x-3">
        <div className="shrink-0 rounded-lg bg-amber-600 p-2">
          <FileText className="h-6 w-6 text-white" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-theme-text-primary text-2xl font-bold">Documents & Files</h1>
          <p className="text-theme-text-secondary text-sm">
            SOPs, policies, forms, and other department files in one place
          </p>
        </div>
      </div>
      {canManage && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => {
              // Fresh access settings and no stale error each time it opens.
              setFolderAccess(EMPTY_FOLDER_ACCESS);
              clearCreateFolderErrors();
              setShowCreateFolder(true);
            }}
            className="bg-theme-surface hover:bg-theme-surface-hover text-theme-text-primary touch:min-h-11 flex items-center space-x-2 rounded-lg px-4 py-2 transition-colors"
          >
            <Folder className="h-4 w-4" aria-hidden="true" />
            <span>New Folder</span>
          </button>
          <button
            onClick={handleOpenUploadModal}
            className="touch:min-h-11 flex items-center space-x-2 rounded-lg bg-amber-700 px-4 py-2 text-white transition-colors hover:bg-amber-800"
          >
            <Upload className="h-4 w-4" />
            <span>Upload Document</span>
          </button>
        </div>
      )}
    </div>
  );

  if (foldersLoading && folderPath.length === 0 && !showAllDocuments) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
          {pageHeader}
          <div className="flex flex-col items-center space-y-4 py-24" role="status" aria-live="polite">
            <Loader2 className="h-10 w-10 animate-spin text-amber-700 dark:text-amber-400" />
            <p className="text-theme-text-secondary text-sm">Loading documents…</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {pageHeader}

        {/* Error Toast */}
        {error && (
          <div className="mb-6 flex items-start space-x-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700 dark:text-red-400" />
            <div className="flex-1">
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {error}
              </p>
            </div>
            <button
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {isFullAdmin && <AdminOnlyFoldersNotice onManage={setManagedFolder} refreshKey={adminOnlyRefresh} />}

        {/* Summary Stats */}
        {summaryError && (
          <div
            className="mb-8 flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3"
            role="status"
          >
            <p className="text-theme-text-secondary text-sm">Unable to load document totals.</p>
            <button
              type="button"
              onClick={() => void fetchSummary()}
              className="shrink-0 rounded-md px-3 py-1.5 text-sm font-medium text-amber-800 transition-colors hover:bg-amber-500/10 dark:text-amber-300"
            >
              Retry
            </button>
          </div>
        )}
        {/* Drawn before its figures arrive: added afterwards, it pushed the
            search box and folders down the page. */}
        {(summary || !summaryError) && (
          <StatGrid columns={4} className="mb-8">
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Total Documents</p>
              <p className="text-theme-text-primary mt-1 text-2xl font-bold">{summary?.total_documents ?? '—'}</p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Folders</p>
              <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-400">
                {summary?.total_folders ?? '—'}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Total Size</p>
              <p className="mt-1 text-2xl font-bold text-blue-700 dark:text-blue-400">
                {summary ? formatFileSize(summary.total_size_bytes) : '—'}
              </p>
            </div>
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Added This Month</p>
              <p className="mt-1 text-2xl font-bold text-green-700 dark:text-green-400">
                {summary?.documents_this_month ?? '—'}
              </p>
            </div>
          </StatGrid>
        )}

        {/* Search & View Toggle */}
        <div className="card mb-6 p-4" role="search" aria-label="Search documents">
          <div className="flex flex-col items-center justify-between gap-4 md:flex-row">
            <div className="relative w-full flex-1 md:max-w-md">
              <Search
                className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 transform"
                aria-hidden="true"
              />
              <label htmlFor="doc-search" className="sr-only">
                Search documents
              </label>
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                id="doc-search"
                type="text"
                placeholder={
                  showAllDocuments
                    ? 'Search all documents…'
                    : currentFolder
                      ? 'Search documents in this folder…'
                      : 'Open a folder to search its documents…'
                }
                value={searchQuery}
                // No generation bump here: fetchDocuments takes its own when
                // the settled search changes. A bump on a keystroke that left
                // the trimmed query unchanged discarded the request in flight
                // and started none, leaving the list loading for good (DOC2-8).
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input placeholder-theme-text-muted pr-4 pl-10 focus:ring-amber-500"
              />
            </div>
            <div className="flex items-center space-x-2">
              {(currentFolder || showAllDocuments) && (
                <button
                  onClick={handleClearFolder}
                  className="touch:min-h-11 flex items-center space-x-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-400"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>All Folders</span>
                </button>
              )}
              <div className="bg-theme-surface-secondary flex rounded-lg p-1" role="group" aria-label="View mode">
                <button
                  onClick={() => setViewMode('grid')}
                  className={`touch:mobile-touch-target rounded-sm p-2.5 ${viewMode === 'grid' ? 'bg-amber-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                >
                  <Grid className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  onClick={() => setViewMode('list')}
                  className={`touch:mobile-touch-target rounded-sm p-2.5 ${viewMode === 'list' ? 'bg-amber-700 text-white' : 'text-theme-text-muted hover:text-theme-text-primary'}`}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                >
                  <List className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <Breadcrumbs items={breadcrumbItems} />

        {/* Folder Browser */}
        {!showAllDocuments && (
          <div className="mb-8">
            <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">
              {currentFolder ? `Folders in ${currentFolder.name}` : 'Folders'}
            </h2>
            {!currentFolder && (
              <div className="mb-4">
                <button
                  onClick={() => setShowAllDocuments(true)}
                  className="stat-card group hover:bg-theme-surface-hover w-full text-left transition hover:border-amber-500/30 md:max-w-xs"
                >
                  <div className="flex items-start space-x-3">
                    <FileText className="h-8 w-8 text-amber-700 transition-transform group-hover:scale-110 dark:text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-theme-text-primary truncate font-semibold">All Documents</h3>
                      <p className="text-theme-text-muted mt-1 text-sm">
                        Every document you can see, including ones with no folder
                      </p>
                    </div>
                  </div>
                </button>
              </div>
            )}
            {foldersLoading ? (
              <div className="card p-8 text-center" role="status" aria-live="polite">
                <Loader2 className="mx-auto mb-3 h-8 w-8 animate-spin text-amber-700 dark:text-amber-400" />
                <p className="text-theme-text-secondary text-sm">Loading folders…</p>
              </div>
            ) : foldersError ? (
              <LoadFailedNotice message={foldersError} onRetry={() => setListsReload((n) => n + 1)} />
            ) : folders.length > 0 ? (
              <div className="card-grid gap-4">
                {folders.map((folder) => (
                  <div key={folder.id} className="relative">
                    <button
                      onClick={() => handleFolderSelect(folder)}
                      className="stat-card group hover:bg-theme-surface-hover h-full w-full text-left transition hover:border-amber-500/30"
                    >
                      <div className="flex items-start space-x-3">
                        <FolderOpen
                          className={`h-8 w-8 ${folderColorClass(folder.color)} transition-transform group-hover:scale-110`}
                        />
                        <div className="min-w-0 flex-1">
                          <h3
                            id={`folder-title-${folder.id}`}
                            className="text-theme-text-primary line-clamp-2 font-semibold break-words"
                          >
                            {folder.name}
                          </h3>
                          <p className="text-theme-text-muted mt-1 text-sm">{folder.description || 'No description'}</p>
                          <p className="text-theme-text-muted mt-2 text-xs">
                            {folder.document_count} {folder.document_count === 1 ? 'document' : 'documents'}
                          </p>
                          {folderRestriction(folder) && (
                            <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              {folderRestriction(folder)}
                            </p>
                          )}
                        </div>
                      </div>
                    </button>
                    {/* A sibling of the card, not inside it: a button cannot hold a button. */}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => setManagedFolder(folder)}
                        className="btn-icon-sm text-theme-text-muted hover:text-theme-text-primary absolute top-2 right-2"
                        // Named "Manage folder" and described by the card's title,
                        // so the folder's own name stays the card's alone.
                        aria-label="Manage folder"
                        aria-describedby={`folder-title-${folder.id}`}
                      >
                        <Settings className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="card p-8 text-center">
                <FolderOpen className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
                <p className="text-theme-text-secondary">{currentFolder ? 'No subfolders.' : 'No folders yet.'}</p>
              </div>
            )}
            {!foldersLoading &&
              !foldersError &&
              (folderTotal > FOLDER_PAGE_SIZE || Math.floor(folderSkip / FOLDER_PAGE_SIZE) + 1 > 1) && (
                <Pagination
                  currentPage={Math.floor(folderSkip / FOLDER_PAGE_SIZE) + 1}
                  totalItems={folderTotal}
                  pageSize={FOLDER_PAGE_SIZE}
                  onPageChange={(page) => setFolderSkip((page - 1) * FOLDER_PAGE_SIZE)}
                  className="mt-4"
                />
              )}
          </div>
        )}

        {/* Documents in Folder */}
        {(currentFolder || showAllDocuments) && (
          <>
            <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">
              {showAllDocuments ? 'Documents' : `Documents in ${currentFolder?.name ?? ''}`}
            </h2>
            {documentsLoading ? (
              <div className="card p-12 text-center" role="status" aria-live="polite">
                <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-amber-700 dark:text-amber-400" />
                <p className="text-theme-text-secondary text-sm">Loading documents…</p>
              </div>
            ) : documentsError ? (
              <LoadFailedNotice message={documentsError} onRetry={() => setListsReload((n) => n + 1)} />
            ) : documents.length > 0 ? (
              viewMode === 'grid' ? (
                <div className="card-grid gap-4">
                  {documents.map((doc) => (
                    <div
                      key={doc.id}
                      data-testid={`document-card-${doc.id}`}
                      className="stat-card group hover:bg-theme-surface-hover transition"
                    >
                      <div className="flex items-start space-x-3">
                        <File className="h-8 w-8 shrink-0 text-amber-700 dark:text-amber-400" />
                        <div className="min-w-0 flex-1">
                          <h3 className="text-theme-text-primary line-clamp-2 font-semibold break-words">
                            {renderDocumentName(doc)}
                          </h3>
                          {doc.description && (
                            <p className="text-theme-text-muted mt-1 line-clamp-2 text-sm">{doc.description}</p>
                          )}
                          {doc.under_correction_since && (
                            <DocumentCorrectionNotice since={doc.under_correction_since} className="mt-2" />
                          )}
                          {/* Download and delete sit on the size row, not beside the
                              title: at their 44px touch size beside it, a 320px
                              phone showed under a third of a document's name. */}
                          <div className="mt-2 flex items-center gap-3">
                            <span className="text-theme-text-muted text-xs">{formatFileSize(doc.file_size)}</span>
                            {doc.file_type && (
                              <span className="text-theme-text-muted text-xs">{fileTypeLabel(doc.file_type)}</span>
                            )}
                            <div className="ml-auto flex shrink-0 items-center gap-1">
                              {doc.source_type === 'meeting_minutes' && (
                                <PublishedMinutesAttachments documentId={doc.id} documentName={doc.name} />
                              )}
                              {doc.has_file && (
                                <button
                                  aria-label="Download document"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDownloadDocument(doc);
                                  }}
                                  className="text-theme-text-muted touch-target-phone p-1 transition hover:text-amber-700 dark:hover:text-amber-400 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
                                  title="Download document"
                                >
                                  <Download className="h-4 w-4" />
                                </button>
                              )}
                              {doc.source_type === HISTORY_DOCUMENT_SOURCE && (
                                <Link
                                  to={`/history/documents/${doc.id}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="text-theme-text-muted touch-target-phone p-1 text-xs underline"
                                >
                                  Managed in History
                                </Link>
                              )}
                              {canManage && doc.source_type !== HISTORY_DOCUMENT_SOURCE && (
                                <button
                                  aria-label="Delete document"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDeleteError(null);
                                    setDeleteConfirm(doc.id);
                                  }}
                                  className="text-theme-text-muted touch-target-phone p-1 transition hover:text-red-800 dark:hover:text-red-400 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
                                  title="Delete document"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-theme-text-muted mt-1 text-xs">
                            {doc.uploader_name ? `Uploaded by ${doc.uploader_name}` : ''}{' '}
                            {formatDate(doc.created_at, tz)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  className="card rwd-table-container overflow-hidden overflow-x-auto"
                  data-mobile-scroll-region
                  aria-label="Documents table"
                  tabIndex={0}
                >
                  <table className="rwd-table rwd-table-narrow w-full">
                    <thead>
                      <tr className="border-theme-surface-border border-b">
                        <th
                          scope="col"
                          className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                        >
                          Name
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                        >
                          Size
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                        >
                          Type
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium uppercase"
                        >
                          Uploaded
                        </th>
                        <th
                          scope="col"
                          className="text-theme-text-muted px-4 py-3 text-right text-xs font-medium uppercase"
                        >
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {documents.map((doc) => (
                        <tr
                          key={doc.id}
                          className="border-theme-surface-border hover:bg-theme-surface-hover border-b transition-colors"
                        >
                          <td data-label="Name" className="rwd-table-lead px-4 py-3">
                            <div className="flex min-w-0 items-center space-x-2">
                              <File className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                              <div className="min-w-0">
                                <p
                                  className="text-theme-text-primary max-w-xs text-sm font-medium wrap-anywhere"
                                  title={doc.name}
                                >
                                  {renderDocumentName(doc)}
                                </p>
                                {doc.description && (
                                  <p
                                    className="text-theme-text-muted max-w-xs text-xs wrap-anywhere"
                                    title={doc.description}
                                  >
                                    {doc.description}
                                  </p>
                                )}
                                {doc.under_correction_since && (
                                  <DocumentCorrectionNotice
                                    since={doc.under_correction_since}
                                    className="mt-1 max-w-md"
                                  />
                                )}
                              </div>
                            </div>
                          </td>
                          <td data-label="Size" className="text-theme-text-secondary px-4 py-3 text-sm">
                            {formatFileSize(doc.file_size)}
                          </td>
                          <td data-label="Type" className="text-theme-text-secondary px-4 py-3 text-sm">
                            {fileTypeLabel(doc.file_type) ?? '-'}
                          </td>
                          <td data-label="Uploaded" className="text-theme-text-muted px-4 py-3 text-sm">
                            {formatDate(doc.created_at, tz)}
                          </td>
                          <td data-label="Actions" className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end space-x-1">
                              {doc.source_type === 'meeting_minutes' && (
                                <PublishedMinutesAttachments documentId={doc.id} documentName={doc.name} />
                              )}
                              {doc.has_file && (
                                <button
                                  aria-label="Download document"
                                  onClick={() => void handleDownloadDocument(doc)}
                                  className="text-theme-text-muted p-1 transition-colors hover:text-amber-700 dark:hover:text-amber-400"
                                  title="Download document"
                                >
                                  <Download className="h-4 w-4" />
                                </button>
                              )}
                              {doc.source_type === HISTORY_DOCUMENT_SOURCE && (
                                <Link
                                  to={`/history/documents/${doc.id}`}
                                  className="text-theme-text-muted p-1 text-xs underline"
                                >
                                  Managed in History
                                </Link>
                              )}
                              {canManage && doc.source_type !== HISTORY_DOCUMENT_SOURCE && (
                                <button
                                  aria-label="Delete document"
                                  onClick={() => {
                                    setDeleteError(null);
                                    setDeleteConfirm(doc.id);
                                  }}
                                  className="text-theme-text-muted p-1 transition-colors hover:text-red-800 dark:hover:text-red-400"
                                  title="Delete document"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <div className="card p-12 text-center">
                <FolderOpen className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
                {/* One empty state serves a folder, All Documents and a search
                    with no hits, so the heading says which of those it is. */}
                <h3 className="text-theme-text-primary mb-2 text-xl font-bold">
                  {debouncedSearch
                    ? 'No Matching Documents'
                    : showAllDocuments
                      ? 'No Documents Yet'
                      : 'No Documents in This Folder'}
                </h3>
                {debouncedSearch && <p className="text-theme-text-secondary mb-6">Try a different search.</p>}
                {/* The member opened this folder deliberately, so it still
                    reports back as empty — only the instruction to upload,
                    which they cannot follow, is withheld. */}
                {canManage && !debouncedSearch && (
                  <p className="text-theme-text-secondary mb-6">
                    {showAllDocuments
                      ? 'Upload a document to add it here.'
                      : 'Upload a document to add it to this folder.'}
                  </p>
                )}
                {canManage && (
                  <button
                    onClick={handleOpenUploadModal}
                    className="inline-flex items-center space-x-2 rounded-lg bg-amber-700 px-6 py-3 text-white transition-colors hover:bg-amber-800"
                  >
                    <Upload className="h-5 w-5" />
                    <span>Upload a Document</span>
                  </button>
                )}
              </div>
            )}
            {!documentsLoading && documents.length > 0 && (
              <div className="mt-6 flex flex-col items-center gap-3" aria-live="polite">
                <p className="text-theme-text-secondary text-sm">
                  Showing 1–{documents.length} of {documentsTotal}
                </p>
                {moreDocumentsError && (
                  <p className="text-sm text-red-800 dark:text-red-300" role="alert">
                    {moreDocumentsError}
                  </p>
                )}
                {documents.length < documentsTotal && (
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={moreDocumentsLoading}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-5 py-2.5 text-white transition-colors hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {moreDocumentsLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    <span>
                      {moreDocumentsLoading
                        ? 'Loading more documents…'
                        : moreDocumentsError
                          ? 'Try again'
                          : 'Load more'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* Empty State - No folder selected and no folders exist */}
        {/* Both the copy and the action here are invitations to start uploading,
            so a member with an empty library gets a blank panel rather than a
            prompt to do something they cannot. */}
        {canManage &&
          !showAllDocuments &&
          !currentFolder &&
          !foldersLoading &&
          !foldersError &&
          folders.length === 0 && (
            <div className="card p-12 text-center">
              <FolderOpen className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
              {/* Shown whenever the root has no folders, which is not the same
                  as having no documents: an upload with no folder is listed
                  under All Documents. So this invites setup rather than
                  claiming the library is empty. */}
              <h3 className="text-theme-text-primary mb-2 text-xl font-bold">Start Your Document Library</h3>
              <p className="text-theme-text-secondary mb-6">
                Upload SOPs, policies, and department files. Create folders to keep them organized.
              </p>
              {canManage && (
                <button
                  onClick={handleOpenUploadModal}
                  className="inline-flex items-center space-x-2 rounded-lg bg-amber-700 px-6 py-3 text-white transition-colors hover:bg-amber-800"
                >
                  <Upload className="h-5 w-5" />
                  <span>Upload a Document</span>
                </button>
              )}
            </div>
          )}

        {previewDocument && (
          <DocumentPreview
            key={previewDocument.id}
            document={previewDocument}
            onClose={() => setPreviewDocument(null)}
          />
        )}

        {/* Upload Modal */}
        {canManage && showUploadModal && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-document-title"
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel
                onClose={requestCloseUpload}
                closeOnEscape={!uploadInFlight}
                className="relative w-full max-w-lg"
              >
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleUploadDocument();
                  }}
                >
                  <div className="px-6 pt-5 pb-4">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 id="upload-document-title" className="text-theme-text-primary text-lg font-medium">
                        Upload Document
                      </h3>
                      <button
                        type="button"
                        data-dialog-close
                        onClick={requestCloseUpload}
                        disabled={uploadInFlight}
                        className="text-theme-text-muted hover:text-theme-text-primary disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label="Close dialog"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="space-y-4">
                      {uploadError && (
                        <p className="alert-danger" role="alert">
                          {uploadError}
                        </p>
                      )}
                      <div className="border-theme-surface-border rounded-lg border-2 border-dashed p-8 text-center transition-colors hover:border-amber-500/50">
                        <Upload className="text-theme-text-muted mx-auto mb-3 h-10 w-10" />
                        {/* No drop handler is wired to this box, so the copy
                          does not offer drag and drop. */}
                        <p className="text-theme-text-primary mb-3 font-medium">Choose the file to upload</p>
                        {/* sr-only, not hidden: a display:none input takes no
                          focus, so the keyboard could never choose a file and
                          Upload stayed disabled (W53-1). The label shows the
                          focus ring the input cannot. */}
                        <input
                          type="file"
                          className="peer sr-only"
                          id="file-upload"
                          aria-required="true"
                          aria-invalid={uploadErrors.file ? true : undefined}
                          aria-describedby={uploadErrors.file ? 'file-upload-error' : undefined}
                          onChange={(e) => {
                            setUploadForm({ ...uploadForm, file: e.target.files?.[0] || null });
                            setUploadErrors((prev) => ({ ...prev, file: undefined }));
                          }}
                        />
                        <label
                          htmlFor="file-upload"
                          className="peer-focus-visible:ring-theme-focus-ring inline-flex cursor-pointer items-center rounded-lg bg-amber-700 px-4 py-2 text-white transition-colors peer-focus-visible:ring-2 hover:bg-amber-800"
                        >
                          Choose File
                        </label>
                        {uploadForm.file && (
                          <p className="mt-2 text-sm break-all text-amber-700 dark:text-amber-400">
                            {uploadForm.file.name}
                          </p>
                        )}
                        {uploadErrors.file && (
                          <p id="file-upload-error" className="mt-2 text-sm text-red-800 dark:text-red-300">
                            {uploadErrors.file}
                          </p>
                        )}
                      </div>

                      <FormField
                        label="Document Name"
                        id="upload-name"
                        error={uploadErrors.name}
                        maxLength={DOCUMENT_NAME_MAX_LENGTH}
                        count={uploadForm.name.length}
                      >
                        {(field) => (
                          <input
                            {...field}
                            type="text"
                            autoComplete="off"
                            value={uploadForm.name}
                            onChange={(e) => {
                              setUploadForm({ ...uploadForm, name: e.target.value });
                              setUploadErrors((prev) => ({ ...prev, name: undefined }));
                            }}
                            className="form-input"
                            placeholder="Optional — uses the file name if left blank"
                          />
                        )}
                      </FormField>

                      <FormField
                        label="Description"
                        id="upload-description"
                        error={uploadErrors.description}
                        maxLength={DESCRIPTION_MAX_LENGTH}
                        count={uploadForm.description.length}
                      >
                        {(field) => (
                          <textarea
                            {...field}
                            rows={2}
                            value={uploadForm.description}
                            onChange={(e) => {
                              setUploadForm({ ...uploadForm, description: e.target.value });
                              setUploadErrors((prev) => ({ ...prev, description: undefined }));
                            }}
                            className="form-input"
                            placeholder="Optional"
                          />
                        )}
                      </FormField>

                      <FormField label="Folder" id="upload-folder" error={uploadErrors.folder}>
                        {(field) => (
                          <UploadFolderPicker
                            field={field}
                            value={uploadForm.folder}
                            onChange={(folder) => {
                              setUploadForm((prev) => ({ ...prev, folder }));
                              setUploadErrors((prev) => ({ ...prev, folder: undefined }));
                            }}
                            currentFolder={currentFolder ?? null}
                            onUnavailable={requireFolderChoice}
                          />
                        )}
                      </FormField>
                    </div>
                  </div>
                  <div className="bg-theme-surface-secondary flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                    <button
                      type="button"
                      onClick={requestCloseUpload}
                      disabled={uploadInFlight}
                      className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className={`inline-flex items-center space-x-2 rounded-lg px-4 py-2 text-white transition-colors ${
                        actionLoading ? 'cursor-not-allowed bg-amber-700 opacity-50' : 'bg-amber-700 hover:bg-amber-800'
                      }`}
                    >
                      {actionLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>Upload</span>
                    </button>
                  </div>
                </form>
              </DialogPanel>
            </div>
          </div>
        )}

        {/* Create Folder Modal */}
        {canManage && (
          <FolderManageDialog
            folder={managedFolder}
            onClose={() => setManagedFolder(null)}
            onChanged={(change) => {
              setManagedFolder(null);
              setAdminOnlyRefresh((n) => n + 1);
              void fetchFolders(currentFolder?.id, ++levelGeneration.current, folderSkip);
              void fetchSummary();
              if (change === 'deleted' && selectedFolder) void fetchDocuments(selectedFolder, debouncedSearch);
            }}
          />
        )}

        {canManage && showCreateFolder && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-folder-title"
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              <DialogPanel onClose={requestCloseCreateFolder} className="relative w-full max-w-lg">
                <form
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateFolder();
                  }}
                >
                  <div className="px-6 pt-5 pb-4">
                    <div className="mb-4 flex items-center justify-between">
                      <h3 id="create-folder-title" className="text-theme-text-primary text-lg font-medium">
                        Create Folder
                      </h3>
                      <button
                        type="button"
                        data-dialog-close
                        onClick={requestCloseCreateFolder}
                        className="text-theme-text-muted hover:text-theme-text-primary"
                        aria-label="Close dialog"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="space-y-4">
                      {createFolderErrors.formError && (
                        <p className="alert-danger" role="alert">
                          {createFolderErrors.formError}
                        </p>
                      )}
                      <p className="text-theme-text-secondary text-sm">
                        Location:{' '}
                        <span className="text-theme-text-primary font-medium">{currentFolder?.name ?? 'Root'}</span>
                        {showAllDocuments && ' (folders created from All Documents are placed at the root)'}
                      </p>
                      <FormField
                        label="Folder Name"
                        required
                        id={CREATE_FOLDER_FIELDS.name.id}
                        error={createFolderErrors.errors.name}
                        maxLength={FOLDER_NAME_MAX_LENGTH}
                        count={folderForm.name.length}
                      >
                        {(field) => (
                          <input
                            {...field}
                            type="text"
                            autoComplete="off"
                            value={folderForm.name}
                            onChange={(e) => {
                              setFolderForm({ ...folderForm, name: e.target.value });
                              createFolderErrors.setError('name', null);
                            }}
                            className="form-input"
                            placeholder="e.g., Safety Bulletins"
                          />
                        )}
                      </FormField>
                      <FormField
                        label="Description"
                        id={CREATE_FOLDER_FIELDS.description.id}
                        error={createFolderErrors.errors.description}
                        maxLength={DESCRIPTION_MAX_LENGTH}
                        count={folderForm.description.length}
                      >
                        {(field) => (
                          <textarea
                            {...field}
                            rows={2}
                            value={folderForm.description}
                            onChange={(e) => {
                              setFolderForm({ ...folderForm, description: e.target.value });
                              createFolderErrors.setError('description', null);
                            }}
                            className="form-input"
                          />
                        )}
                      </FormField>
                      <FolderAccessFields
                        idPrefix="create-folder"
                        value={folderAccess}
                        onChange={(next) => {
                          setFolderAccess(next);
                          createFolderErrors.setFormError(null);
                        }}
                      />
                    </div>
                  </div>
                  <div className="bg-theme-surface-secondary flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                    <button
                      type="button"
                      onClick={requestCloseCreateFolder}
                      className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className={`inline-flex items-center space-x-2 rounded-lg px-4 py-2 text-white transition-colors ${
                        actionLoading ? 'cursor-not-allowed bg-amber-700 opacity-50' : 'bg-amber-700 hover:bg-amber-800'
                      }`}
                    >
                      {actionLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>Create Folder</span>
                    </button>
                  </div>
                </form>
              </DialogPanel>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {canManage && deleteConfirm && (
          <div
            className="fixed inset-0 z-50 overflow-y-auto overscroll-contain"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-document-title"
            aria-describedby="delete-document-body"
          >
            <div className="flex min-h-screen items-center justify-center px-4">
              <div className="modal-overlay" aria-hidden="true" />
              {/* Held open while the delete runs: closing it did not stop the
                  delete, and a refusal then landed on the next document's
                  dialog. */}
              <DialogPanel
                onClose={closeDeleteDialog}
                closeOnEscape={!actionLoading}
                className="relative w-full max-w-sm"
              >
                <div className="px-6 pt-5 pb-4">
                  <div className="flex items-start space-x-3">
                    <div className="rounded-full bg-red-500/10 p-2">
                      <AlertCircle className="h-6 w-6 text-red-700 dark:text-red-400" />
                    </div>
                    <div>
                      <h3 id="delete-document-title" className="text-theme-text-primary text-lg font-medium">
                        Delete Document
                      </h3>
                      <p id="delete-document-body" className="text-theme-text-muted mt-1 text-sm">
                        {deleteTarget ? (
                          <>
                            This permanently deletes the document{' '}
                            <span className="text-theme-text-primary font-medium break-all">{deleteTarget.name}</span>{' '}
                            and its file. You can&apos;t undo this.
                          </>
                        ) : (
                          <>This permanently deletes the document and its file. You can&apos;t undo this.</>
                        )}
                      </p>
                      {deleteError && (
                        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                          {deleteError}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="bg-theme-surface-secondary flex justify-end space-x-3 rounded-b-lg px-6 py-3">
                  <button
                    onClick={closeDeleteDialog}
                    disabled={actionLoading}
                    className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      void handleDeleteDocument(deleteConfirm);
                    }}
                    disabled={actionLoading}
                    className="btn-primary inline-flex items-center space-x-2"
                  >
                    {actionLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>Delete Document</span>
                  </button>
                </div>
              </DialogPanel>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DocumentsPage;
