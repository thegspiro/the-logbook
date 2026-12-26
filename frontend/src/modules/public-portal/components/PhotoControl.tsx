/**
 * One photo on the public website: what is there now, and a dialog to add,
 * change or remove it. Each change is saved when the dialog's own Save is
 * pressed, apart from any other form on the screen.
 */

import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ImageIcon } from 'lucide-react';
import { Modal } from '../../../components/Modal';
import { ErrorSummary, FormField } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { getErrorMessage } from '../../../utils/errorHandling';
import { photoImageUrl } from '../services/publicSiteApi';
import type { PublicSitePhoto, PublicSitePhotoFocus, PublicSitePhotoValues } from '../types/publicSite';

// Mirrors the limits in backend/app/api/v1/endpoints/public_site.py and
// backend/app/models/public_site.py.
const ACCEPTED = 'image/jpeg,image/png,image/webp';
const MAX_MEGABYTES = 15;
const MAX_ALT_LENGTH = 200;

const FOCUS_OPTIONS: readonly { value: PublicSitePhotoFocus; label: string; className: string }[] = [
  { value: 'center', label: 'The middle', className: 'object-center' },
  { value: 'top', label: 'The top', className: 'object-top' },
  { value: 'bottom', label: 'The bottom', className: 'object-bottom' },
  { value: 'left', label: 'The left side', className: 'object-left' },
  { value: 'right', label: 'The right side', className: 'object-right' },
];

const focusClass = (focus: PublicSitePhotoFocus): string =>
  FOCUS_OPTIONS.find((option) => option.value === focus)?.className ?? 'object-center';

type PhotoFormField = 'file' | 'alt_text';

interface PhotoControlProps {
  /** Where the photo goes, such as "Join us" or a post's title. Names the buttons and the dialog. */
  place: string;
  /** Unique among the photos on the screen; the dialog's fields are named from it. */
  id: string;
  photo: PublicSitePhoto | null;
  disabled?: boolean | undefined;
  save: (values: PublicSitePhotoValues) => Promise<PublicSitePhoto>;
  remove: () => Promise<void>;
  onChange: (photo: PublicSitePhoto | null) => void;
}

export const PhotoControl: React.FC<PhotoControlProps> = ({ place, id, photo, disabled, save, remove, onChange }) => {
  const { confirm } = useConfirm();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [altText, setAltText] = useState('');
  const [focus, setFocus] = useState<PublicSitePhotoFocus>('center');
  const [busy, setBusy] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const fields: FieldSpecs<PhotoFormField> = {
    file: { id: `${id}-file`, label: 'Photo' },
    alt_text: { id: `${id}-alt`, label: 'Describe the photo' },
  };
  const { errors, formError, summary, clear, setError, setErrors, setFromApiError, focusFirst } =
    useFieldErrors(fields);

  // The chosen file's address lives until it is revoked, for the life of the tab.
  useEffect(() => {
    if (!file) {
      setLocalUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const start = () => {
    clear();
    setFile(null);
    setAltText(photo?.alt_text ?? '');
    setFocus(photo?.focus ?? 'center');
    setOpen(true);
  };

  const dirty = file !== null || altText !== (photo?.alt_text ?? '') || focus !== (photo?.focus ?? 'center');

  const choose = (chosen: File | null) => {
    if (chosen && chosen.size > MAX_MEGABYTES * 1024 * 1024) {
      setError('file', `Photos must be ${MAX_MEGABYTES} MB or smaller`);
      setFile(null);
      return;
    }
    setError('file', null);
    setFile(chosen);
  };

  const submit = async () => {
    const missing = {
      // A file that was refused is still a replacement somebody asked for:
      // saving without it would put its description on the old photo.
      ...(errors.file ? { file: errors.file } : file || photo ? {} : { file: 'Choose a photo' }),
      ...(altText.trim() ? {} : { alt_text: 'Describe the photo for people who cannot see it' }),
    };
    if (Object.keys(missing).length > 0) {
      setErrors(missing);
      focusFirst(missing);
      return;
    }
    setBusy(true);
    clear();
    try {
      const updated = await save({ file, alt_text: altText.trim(), focus });
      onChange(updated);
      setOpen(false);
      toast.success('Photo saved');
    } catch (err: unknown) {
      setFromApiError(err, 'Could not save the photo');
      setFocusKey((key) => key + 1);
    } finally {
      setBusy(false);
    }
  };

  const takeOut = async () => {
    const ok = await confirm({
      title: 'Remove this photo?',
      message: `The photo for “${place}” comes off the website at once. It is not kept, so you would need the file to add it again.`,
      confirmLabel: 'Remove photo',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await remove();
      onChange(null);
      toast.success('Photo removed');
      // The button that was pressed is gone with the photo.
      addButton.current?.focus();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not remove the photo'));
    } finally {
      setBusy(false);
    }
  };

  const shown = localUrl ?? (photo ? photoImageUrl(photo) : null);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="border-theme-surface-border bg-theme-surface-secondary flex aspect-video w-36 shrink-0 items-center justify-center overflow-hidden rounded-md border">
        {photo ? (
          <img
            src={photoImageUrl(photo)}
            alt={photo.alt_text}
            className={`h-full w-full object-cover ${focusClass(photo.focus)}`}
          />
        ) : (
          <ImageIcon className="text-theme-text-muted h-6 w-6" aria-hidden="true" />
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button ref={addButton} type="button" className="btn-secondary" disabled={disabled || busy} onClick={start}>
          {photo ? 'Change photo' : 'Add photo'} <span className="sr-only">for {place}</span>
        </button>
        {photo && (
          <button type="button" className="btn-secondary" disabled={disabled || busy} onClick={() => void takeOut()}>
            Remove photo <span className="sr-only">for {place}</span>
          </button>
        )}
      </div>

      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title={`Photo: ${place}`}
        size="lg"
        isDirty={dirty}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="submit" className="btn-primary" disabled={busy || !dirty}>
              {busy ? 'Saving…' : 'Save photo'}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <ErrorSummary items={summary} formError={formError} focusKey={focusKey} title="This could not be saved" />
          {shown && (
            <img
              src={shown}
              alt={altText || 'The photo you chose'}
              className={`aspect-video w-full rounded-md object-cover ${focusClass(focus)}`}
            />
          )}
          <FormField
            id={fields.file.id}
            label={photo ? 'Replace it with another photo' : fields.file.label}
            {...(photo ? { optional: true } : { required: true })}
            hint={`JPEG, PNG or WebP, up to ${MAX_MEGABYTES} MB. The place it was taken is removed from the file. Use a photo your department may publish, with the agreement of anyone who can be recognized.`}
            error={errors.file}
          >
            {(field) => (
              <input
                {...field}
                type="file"
                accept={ACCEPTED}
                className="form-input"
                disabled={busy}
                onChange={(event) => choose(event.target.files?.[0] ?? null)}
              />
            )}
          </FormField>
          <FormField
            id={fields.alt_text.id}
            label={fields.alt_text.label}
            required
            hint="Read aloud to people who cannot see it, for example: Two members in air packs at a training door."
            error={errors.alt_text}
            maxLength={MAX_ALT_LENGTH}
            count={altText.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={altText}
                disabled={busy}
                onChange={(event) => {
                  setAltText(event.target.value);
                  setError('alt_text', null);
                }}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-focus`}
            label="Part to keep in view"
            hint="The website trims a photo to fit its frame. The picture above shows what is kept."
          >
            {(field) => (
              <select
                {...field}
                className="form-input"
                value={focus}
                disabled={busy}
                onChange={(event) =>
                  setFocus(FOCUS_OPTIONS.find((option) => option.value === event.target.value)?.value ?? 'center')
                }
              >
                {FOCUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        </div>
      </Modal>
    </div>
  );
};

export default PhotoControl;
