import React from 'react';
import { EyeOff, Pencil } from 'lucide-react';
import { ANONYMIZABLE_STATUSES, SEPARATED_STATUSES, UserStatus, userStatusLabel } from '../../constants/enums';
import { displayNameOf } from '../../utils/memberName';
import { statusDialogFor, type MemberStatusDialog } from '../../utils/memberStatusDialog';
import type { UserWithRoles } from '../../types/role';
import { PropertyReturnPreview } from './PropertyReturnPreview';
import { StatusChangeReason } from './StatusChangeReason';
import { UndoDropControl } from './UndoDropControl';

interface MemberStatusControlsProps {
  member: UserWithRoles;
  isSelf: boolean;
  tz: string;
  onOpenDialog: (dialog: MemberStatusDialog) => void;
  onUndone: () => void | Promise<void>;
}

/**
 * A member's account status and everything a members.manage holder may do with
 * it. The dialogs it asks for are `MemberStatusDialogs`, which the page mounts
 * because its header can open them too.
 */
export const MemberStatusControls: React.FC<MemberStatusControlsProps> = ({
  member,
  isSelf,
  tz,
  onOpenDialog,
  onUndone,
}) => {
  const memberName = displayNameOf(member) || member.username;
  const changeLabel = member.status === UserStatus.ARCHIVED ? 'Reactivate member' : 'Change status';
  return (
    <>
      <p className="text-theme-text-muted text-xs font-medium uppercase">Status</p>
      <div className="mt-1 flex items-center gap-2">
        <p className="text-theme-text-primary text-sm">{userStatusLabel(member.status)}</p>
        <button
          type="button"
          onClick={() => onOpenDialog(statusDialogFor(member.status))}
          className="text-theme-text-muted touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center transition hover:text-blue-500"
          title={changeLabel}
          aria-label={changeLabel}
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </div>
      <StatusChangeReason userId={member.id} tz={tz} refreshKey={member.status} />
      {member.status === UserStatus.ACTIVE && (
        <p className="text-theme-text-muted mt-1 text-xs">
          You see this because you manage members. Other members see a status only when it is not Active.
        </p>
      )}
      {/* W15-3: a drop made by mistake can be undone for a week, and a member
          recorded as deceased at any time;
          the control asks the server whether it still can. */}
      {!isSelf &&
        (member.status === UserStatus.DROPPED_VOLUNTARY ||
          member.status === UserStatus.DROPPED_INVOLUNTARY ||
          member.status === UserStatus.DECEASED) && (
          <UndoDropControl
            userId={member.id}
            memberName={memberName}
            deceased={member.status === UserStatus.DECEASED}
            tz={tz}
            onUndone={onUndone}
          />
        )}
      {/* What a drop would ask the member to return, before the
          officer drops them; read-only, same grant as the drop. */}
      {!isSelf && !(SEPARATED_STATUSES as readonly string[]).includes(member.status) && (
        <PropertyReturnPreview userId={member.id} memberName={memberName} />
      )}
      {/* Only a departed member can be anonymized; the backend
          refuses every other status and the caller's own record. */}
      {!isSelf && (ANONYMIZABLE_STATUSES as readonly string[]).includes(member.status) && (
        <button
          type="button"
          onClick={() => onOpenDialog('anonymize')}
          className="touch:min-h-11 mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-red-700 hover:underline dark:text-red-400"
        >
          <EyeOff className="h-4 w-4" />
          Anonymize member
        </button>
      )}
    </>
  );
};
