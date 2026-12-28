import React, { useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { userService } from '../../services/api';
import { MAX_AVATAR_SIZE } from '../../constants/config';
import { useConfirm } from '../../contexts/ConfirmContext';
import { getErrorMessage } from '../../utils/errorHandling';
import { displayNameOf, givenName } from '../../utils/memberName';
import type { UserWithRoles } from '../../types/role';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface MemberPhotoProps {
  member: UserWithRoles;
  canEdit: boolean;
  isSelf: boolean;
  onChange: (photoUrl: string | undefined) => void;
  /** Where the message is shown is the page's choice; null clears it. */
  onError: (message: string | null) => void;
}

/** A member's photo, or their initial, with upload and remove for those who may change it. */
export const MemberPhoto: React.FC<MemberPhotoProps> = ({ member, canEdit, isSelf, onChange, onError }) => {
  const { confirm } = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_TYPES.includes(file.type)) {
      onError('Choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_AVATAR_SIZE) {
      onError('Image must be under 5MB.');
      return;
    }

    try {
      setUploading(true);
      onError(null);
      const result = await userService.uploadPhoto(member.id, file);
      onChange(result.photo_url);
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Unable to upload photo.'));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemove = async () => {
    const confirmed = await confirm({
      title: 'Remove profile photo?',
      message: isSelf
        ? 'Your photo is removed from your profile and the roster. You can upload a new one at any time.'
        : 'This member’s photo is removed from their profile and the roster. A new one can be uploaded at any time.',
      confirmLabel: 'Remove photo',
      cancelLabel: 'Keep it',
    });
    if (!confirmed) return;
    try {
      setUploading(true);
      onError(null);
      await userService.deletePhoto(member.id);
      onChange(undefined);
    } catch (err: unknown) {
      onError(getErrorMessage(err, 'Unable to remove photo.'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="group relative shrink-0">
      {member.photo_url ? (
        <img
          src={member.photo_url}
          alt={displayNameOf(member) || member.username}
          className="h-20 w-20 rounded-full object-cover"
        />
      ) : (
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-indigo-100">
          <span className="text-2xl font-bold text-indigo-600">
            {(givenName(member)[0] || member.username?.[0] || '?').toUpperCase()}
          </span>
        </div>
      )}
      {canEdit && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Photo file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleUpload(e);
            }}
          />
          {uploading ? (
            <div className="absolute inset-0 flex items-center justify-center rounded-full bg-slate-900">
              <span className="text-xs text-white">Uploading...</span>
            </div>
          ) : (
            // The whole circle is the target; the badge at its edge says so
            // without covering the photo or the initial.
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="focus-visible:ring-theme-focus-ring absolute inset-0 rounded-full focus-visible:ring-2 focus-visible:outline-hidden"
              aria-label={member.photo_url ? 'Change photo' : 'Upload photo'}
              title={member.photo_url ? 'Change photo' : 'Upload photo'}
            >
              <span className="absolute -right-0.5 -bottom-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-slate-800 text-white transition-colors group-hover:bg-slate-600">
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </button>
          )}
        </>
      )}
      {canEdit && member.photo_url && (
        <button
          type="button"
          onClick={() => {
            void handleRemove();
          }}
          className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-800 text-xs text-white transition-opacity hover:bg-red-900 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
          aria-label="Remove photo"
          title="Remove photo"
        >
          &times;
        </button>
      )}
    </div>
  );
};
