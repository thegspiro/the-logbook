/**
 * Create or edit a short link.
 *
 * The short name is chosen once: it is what gets printed on the flyer, so an
 * existing link's name is shown and cannot be changed. Where the link goes,
 * its label, its expiry and whether it is on can all change later.
 */

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/Modal';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { placeApiError, useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatForDateTimeInput, localToUTC } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';
import { linksService } from '../services/api';
import type { ShortLink, ShortLinkUpdate } from '../types';
import {
  MAX_CODE_LENGTH,
  MAX_DESTINATION_LENGTH,
  MAX_TITLE_LENGTH,
  codeProblem,
  destinationProblem,
  shortUrl,
} from '../utils/shortLinks';

interface ShortLinkFormModalProps {
  link: ShortLink | null;
  onClose: () => void;
  onSaved: (link: ShortLink) => void;
}

type LinkField = 'destination' | 'title' | 'code' | 'expiresAt';

/** In the order they appear, so the first failing one takes focus. */
const LINK_FIELDS: FieldSpecs<LinkField> = {
  destination: { id: 'link-destination', label: 'Goes to', apiKeys: ['destination_url'] },
  title: { id: 'link-title', label: 'Label' },
  code: { id: 'link-code', label: 'Short name' },
  expiresAt: { id: 'link-expires', label: 'Expires', apiKeys: ['expires_at'] },
};

/** The backend's 400 for a short name another link already holds. */
const CODE_TAKEN = /already in use/i;

const ShortLinkFormModal: React.FC<ShortLinkFormModalProps> = ({ link, onClose, onSaved }) => {
  const tz = useTimezone();
  const [destination, setDestination] = useState(link?.destination_url ?? '');
  const [title, setTitle] = useState(link?.title ?? '');
  const [code, setCode] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => formatForDateTimeInput(link?.expires_at, tz));
  const [isActive, setIsActive] = useState(link?.is_active ?? true);
  const [isSaving, setIsSaving] = useState(false);
  const [savedExcept, setSavedExcept] = useState(false);
  const [partlySaved, setPartlySaved] = useState<ShortLink | null>(null);
  const fieldErrors = useFieldErrors(LINK_FIELDS);
  const errors = fieldErrors.errors;
  const clearError = (field: LinkField) => fieldErrors.setError(field, null);

  const values = JSON.stringify([destination, title, code, expiresAt, isActive]);
  const [initialValues] = useState(values);
  // Called here rather than given to Modal so Cancel asks too.
  // A partial save has already changed the link, so leaving hands it to the
  // page, which would otherwise keep showing the old values.
  const requestClose = useDiscardGuard({
    isDirty: values !== initialValues,
    onClose: () => (partlySaved ? onSaved(partlySaved) : onClose()),
  });

  const showErrors = (next: FieldErrors<LinkField>) => {
    fieldErrors.setErrors(next);
    fieldErrors.focusFirst(next);
  };

  const localProblems = (): FieldErrors<LinkField> => {
    const refused: FieldErrors<LinkField> = {};
    const destinationError = destinationProblem(destination);
    if (destinationError) refused.destination = destinationError;
    if (title.trim().length > MAX_TITLE_LENGTH) refused.title = `Use at most ${MAX_TITLE_LENGTH} characters.`;
    if (!link) {
      const codeError = codeProblem(code);
      if (codeError) refused.code = codeError;
    }
    if (expiresAt) {
      const instant = localToUTC(expiresAt, tz);
      if (!instant) refused.expiresAt = 'Enter a date and a time.';
      // A new link that has already expired never redirects. An existing one
      // may keep the past date it expired on.
      else if (!link && new Date(instant).getTime() <= Date.now()) {
        refused.expiresAt = 'Choose a time in the future.';
      }
    }
    return refused;
  };

  /**
   * A new link is created only once nothing is refused. An edit is a single
   * save (owner rule of 2026-11-05): a refused field is left out of the
   * request, which the server reads as "unchanged", the rest is saved, and
   * the dialog stays open with that field flagged.
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let refused = localProblems();
    setSavedExcept(false);
    fieldErrors.setFormError(null);
    if (!link && Object.keys(refused).length > 0) {
      showErrors(refused);
      return;
    }
    setIsSaving(true);
    try {
      if (!link) {
        const saved = await linksService.create({
          destination_url: destination.trim(),
          title: title.trim() || undefined,
          code: code.trim().toLowerCase() || undefined,
          expires_at: localToUTC(expiresAt, tz) || undefined,
        });
        toast.success('Link created');
        onSaved(saved);
        return;
      }
      const updateFor = (skip: FieldErrors<LinkField>): ShortLinkUpdate => ({
        ...(skip.destination ? {} : { destination_url: destination.trim() }),
        ...(skip.title ? {} : { title: blankToNull(title) }),
        ...(skip.expiresAt ? {} : { expires_at: blankToNull(localToUTC(expiresAt, tz)) }),
        is_active: isActive,
      });
      let saved: ShortLink;
      try {
        saved = await linksService.update(link.id, updateFor(refused));
      } catch (err: unknown) {
        const mapped = placeApiError(LINK_FIELDS, err);
        if (!mapped || Object.keys(mapped.fieldErrors).length === 0 || mapped.unmatched.length > 0) throw err;
        refused = { ...refused, ...mapped.fieldErrors };
        saved = await linksService.update(link.id, updateFor(refused));
      }
      if (Object.keys(refused).length > 0) {
        showErrors(refused);
        setSavedExcept(true);
        setPartlySaved(saved);
        return;
      }
      toast.success('Link updated');
      onSaved(saved);
    } catch (err: unknown) {
      const mapped = placeApiError(LINK_FIELDS, err);
      if (mapped) {
        showErrors({ ...refused, ...mapped.fieldErrors });
        fieldErrors.setFormError(mapped.unmatched.length ? mapped.unmatched.join(' ') : null);
        return;
      }
      // Said in the dialog, not in a toast behind it. A taken short name is
      // the one refusal that belongs to a field.
      const message = getErrorMessage(err, 'Unable to save the link.');
      if (!link && CODE_TAKEN.test(message)) {
        showErrors({ ...refused, code: 'That short name is already in use. Choose another.' });
      } else {
        fieldErrors.setErrors(refused);
        fieldErrors.setFormError(message);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const previewCode = code.trim().toLowerCase();

  return (
    <Modal
      isOpen
      onClose={requestClose}
      title={link ? 'Edit link' : 'New short link'}
      size="md"
      noValidate
      onSubmit={(e) => void handleSubmit(e)}
      footer={
        <>
          <button type="submit" className="btn-primary" disabled={isSaving}>
            {isSaving ? 'Saving…' : link ? 'Save link' : 'Create link'}
          </button>
          <button type="button" onClick={requestClose} className="btn-secondary">
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {savedExcept && (
          <p role="status" className="alert-warning text-theme-text-primary text-sm">
            Saved, except the field flagged below, which keeps its stored value. Fix it and save again.
          </p>
        )}
        {fieldErrors.formError && (
          <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
            {fieldErrors.formError}
          </p>
        )}
        <FormField
          label="Goes to"
          required
          id={LINK_FIELDS.destination.id}
          error={errors.destination}
          hint="The full address visitors are sent to. You can change it later without reprinting the short link."
        >
          {(field) => (
            <input
              {...field}
              type="url"
              inputMode="url"
              autoComplete="off"
              className="form-input"
              maxLength={MAX_DESTINATION_LENGTH}
              value={destination}
              onChange={(e) => {
                setDestination(e.target.value);
                clearError('destination');
              }}
              placeholder="https://"
            />
          )}
        </FormField>
        <FormField
          label={
            <>
              Label <span className="text-theme-text-muted font-normal">(only your department sees it)</span>
            </>
          }
          id={LINK_FIELDS.title.id}
          error={errors.title}
          maxLength={MAX_TITLE_LENGTH}
          count={title.length}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              className="form-input"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                clearError('title');
              }}
              placeholder="e.g. Open house flyer"
            />
          )}
        </FormField>
        {link ? (
          <div>
            <p className="form-label">Short link</p>
            <p className="text-theme-text-primary text-sm break-all">{shortUrl(link)}</p>
            <p className="text-theme-text-muted mt-1 text-xs">
              A short name cannot change once the link exists, so anything already printed keeps working.
            </p>
          </div>
        ) : (
          <FormField
            label={
              <>
                Short name <span className="text-theme-text-muted font-normal">(optional)</span>
              </>
            }
            id={LINK_FIELDS.code.id}
            error={errors.code}
            hint={
              previewCode
                ? `Your link will be ${shortUrl({ short_path: `/go/${previewCode}` })}`
                : 'Letters, numbers and hyphens. Leave it blank and a short one is made for you. It cannot be changed later.'
            }
          >
            {(field) => (
              <input
                {...field}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="form-input"
                maxLength={MAX_CODE_LENGTH}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  clearError('code');
                }}
                placeholder="e.g. open-house"
              />
            )}
          </FormField>
        )}
        <FormField
          label={
            <>
              Expires <span className="text-theme-text-muted font-normal">(optional)</span>
            </>
          }
          id={LINK_FIELDS.expiresAt.id}
          error={errors.expiresAt}
          hint="After this time the link stops redirecting. Leave it blank to keep the link going."
        >
          {(field) => (
            <input
              {...field}
              type="datetime-local"
              className="form-input"
              value={expiresAt}
              onChange={(e) => {
                setExpiresAt(e.target.value);
                clearError('expiresAt');
              }}
            />
          )}
        </FormField>
        {link && (
          <label className="text-theme-text-primary touch:min-h-[44px] flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="form-checkbox mt-0.5"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <span>
              Link is on
              <span className="text-theme-text-muted block text-xs">
                Off, the link shows visitors a &ldquo;not available&rdquo; page. Its clicks and settings are kept.
              </span>
            </span>
          </label>
        )}
      </div>
    </Modal>
  );
};

export default ShortLinkFormModal;
