import { useCallback, useEffect, useState } from 'react';
import { Camera, Download, FileText, Loader2, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { FileDropzone } from '@/components/ux/FileDropzone';
import { PromptDialog } from '@/components/ux/PromptDialog';
import { useConfirm } from '@/contexts/ConfirmContext';
import { facilitiesService, type FacilityDocument, type FacilityPhoto } from '@/services/facilitiesServices';
import { documentsService } from '@/services/documentsService';
import { saveFile } from '@/utils/fileDownload';
import { getErrorMessage } from '@/utils/errorHandling';
import { blankToNull } from '@/utils/formValues';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';

// The server's limits for a facility upload: images are stored as photos and
// capped at 20 MB, anything else as a document and capped at 50 MB. The
// dropzone enforces the larger; upload() refuses an oversized image itself, so
// it is turned away here rather than after the whole file has been sent.
const MAX_DOCUMENT_MB = 50;
const MAX_PHOTO_MB = 20;

interface EditTarget {
  kind: 'photo' | 'document';
  item: FacilityPhoto | FacilityDocument;
}

interface FilesSectionProps {
  facilityId: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewSensitive: boolean;
}

/** Photos are baseline operational records; facility documents are sensitive. */
/** The caption of a photo, or the description of a document. */
const noteOn = (item: FacilityPhoto | FacilityDocument) =>
  ('caption' in item && item.caption) || ('description' in item && item.description) || null;

export default function FilesSection({
  facilityId,
  canCreate,
  canEdit,
  canDelete,
  canViewSensitive,
}: FilesSectionProps) {
  const [photos, setPhotos] = useState<FacilityPhoto[]>([]);
  const [documents, setDocuments] = useState<FacilityDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  // The server's refusal of a caption or description, shown on the field
  // rather than in a toast, with the dialog left open (forms review F-2).
  const [editError, setEditError] = useState<string | null>(null);
  const { confirm } = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextPhotos, nextDocuments] = await Promise.all([
        facilitiesService.getPhotos({ facility_id: facilityId }),
        canViewSensitive ? facilitiesService.getFacilityDocuments({ facility_id: facilityId }) : Promise.resolve([]),
      ]);
      setPhotos(nextPhotos);
      setDocuments(nextDocuments);
      setLoadError(false);
    } catch {
      // Not empty lists: "Photos (0)" would state a fact the failed request
      // cannot vouch for.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [canViewSensitive, facilityId]);

  useEffect(() => void load(), [load]);

  const upload = async ([file]: File[]) => {
    if (!file) return;
    // A desktop browser often reports no type for a HEIC; its name still
    // says photo, and the server converts it to a JPEG either way.
    const isPhoto = file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name);
    if (isPhoto && file.size > MAX_PHOTO_MB * 1024 * 1024) {
      toast.error(`${file.name} is over the ${MAX_PHOTO_MB} MB limit for photos.`);
      return;
    }
    setUploading(true);
    try {
      // One step through the facility's own endpoint: the file is stored as a
      // document in the facility's folder behind facilities rights, so a
      // facilities manager without documents.manage can upload too.
      if (isPhoto) await facilitiesService.uploadPhoto(facilityId, file);
      else await facilitiesService.uploadFacilityDocument(facilityId, file, 'facility_record');
      toast.success(`${file.name} uploaded`);
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, 'Failed to upload file'));
    } finally {
      setUploading(false);
    }
  };

  const download = async (documentId: string, name: string) => {
    try {
      saveFile(await documentsService.downloadDocument(documentId, name));
    } catch (error) {
      toast.error(getErrorMessage(error, `Unable to download ${name}`));
    }
  };

  const submitEdit = async (value: string) => {
    if (!editTarget) return;
    const target = editTarget;
    const { kind, item } = target;
    setEditError(null);
    try {
      if (kind === 'photo') await facilitiesService.updatePhoto(item.id, { caption: blankToNull(value) });
      else await facilitiesService.updateFacilityDocument(item.id, { description: blankToNull(value) });
    } catch (error) {
      // Leave the dialog open on failure, with the reason on the field:
      // closing it would discard the text the user typed.
      setEditError(getErrorMessage(error, kind === 'photo' ? 'Unable to save caption' : 'Unable to save description'));
      return;
    }
    // Only close the dialog this request opened -- a slower earlier submit
    // completing after the user dismissed it and opened a different edit
    // must not clear (and discard) that second, still-open edit.
    setEditTarget((current) => (current === target ? null : current));
    await load();
  };

  const remove = async (kind: 'photo' | 'document', item: FacilityPhoto | FacilityDocument) => {
    if (
      !(await confirm({
        title: `Delete ${kind}?`,
        message: `Remove “${item.fileName ?? 'file'}” from this facility? If it was uploaded here and nothing else uses it, the file is deleted from Documents too.`,
        confirmLabel: 'Delete',
        variant: 'danger',
      }))
    )
      return;
    // Matching upload()/load() in this component: without the catch a failed
    // delete is an unhandled rejection with no toast and no UI change, which
    // reads to the user exactly like a delete that worked.
    try {
      if (kind === 'photo') await facilitiesService.deletePhoto(item.id);
      else await facilitiesService.deleteFacilityDocument(item.id);
    } catch (error) {
      toast.error(getErrorMessage(error, `Unable to delete ${kind}`));
    } finally {
      await load();
    }
  };

  if (loading)
    return (
      <div className="card flex justify-center p-10" role="status">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );

  const list = (kind: 'photo' | 'document', items: Array<FacilityPhoto | FacilityDocument>) => (
    <div className="card p-6">
      <h2 className="text-theme-text-primary mb-4 flex items-center gap-2 font-bold">
        {kind === 'photo' ? <Camera className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
        {kind === 'photo' ? 'Photos' : 'Documents'} ({items.length})
      </h2>
      {items.length === 0 ? (
        <p className="text-theme-text-muted py-6 text-center">
          No {kind === 'photo' ? 'photos' : 'documents'} uploaded.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className="card-secondary flex items-center justify-between p-3">
              <span className="min-w-0">
                <span className="text-theme-text-primary block truncate">{item.fileName}</span>
                {noteOn(item) && (
                  <span className="text-theme-text-muted block text-sm break-words">{noteOn(item)}</span>
                )}
              </span>
              <div className="flex gap-1">
                {item.documentId && (
                  <button
                    aria-label={`Download ${item.fileName}`}
                    onClick={() => void download(item.documentId ?? '', item.fileName ?? 'file')}
                    className="p-2"
                  >
                    <Download className="h-4 w-4" />
                  </button>
                )}
                {canEdit && (
                  <button
                    aria-label={`Edit ${item.fileName}`}
                    onClick={() => {
                      setEditError(null);
                      setEditTarget({ kind, item });
                    }}
                    className="p-2"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                )}
                {canDelete && (
                  <button
                    aria-label={`Delete ${item.fileName}`}
                    onClick={() => void remove(kind, item)}
                    className="p-2 text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {canCreate && (
        <div className="card p-6">
          <FileDropzone
            onFilesSelected={(files) => void upload(files)}
            label={uploading ? 'Uploading…' : 'Upload a photo or document'}
            maxSizeMB={MAX_DOCUMENT_MB}
          />
          {!canViewSensitive && (
            <p className="text-theme-text-muted mt-2 text-sm">
              You can upload a document, but only people with access to sensitive facility records see it listed.
            </p>
          )}
        </div>
      )}
      {loadError ? (
        <LoadFailedNotice message="Failed to load facility files." onRetry={() => void load()} />
      ) : (
        <>
          {list('photo', photos)}
          {canViewSensitive && list('document', documents)}
        </>
      )}
      <PromptDialog
        isOpen={editTarget !== null}
        onClose={() => setEditTarget(null)}
        onSubmit={(value) => void submitEdit(value)}
        title={editTarget?.kind === 'photo' ? 'Edit photo caption' : 'Edit document description'}
        label={editTarget?.kind === 'photo' ? 'Caption' : 'Description'}
        defaultValue={
          editTarget
            ? ((editTarget.kind === 'photo'
                ? (editTarget.item as FacilityPhoto).caption
                : (editTarget.item as FacilityDocument).description) ?? '')
            : ''
        }
        required={false}
        confirmLabel="Save"
        askBeforeDiscard
        error={editError}
      />
    </div>
  );
}
