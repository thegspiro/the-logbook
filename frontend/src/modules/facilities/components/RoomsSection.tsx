/**
 * RoomsSection — Manage rooms within a facility.
 *
 * Rooms nest: a quartermaster's storage space lives inside the volunteer
 * office, which lives on the facility. The list is rendered as that tree, and
 * each room's form carries a "Located inside" parent picker.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router';
import { Check, Copy, CornerDownRight, DoorOpen, Plus, Trash2, Loader2, Pencil, QrCode, Save } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import toast from 'react-hot-toast';
import { copyToClipboard } from '../../../utils/clipboard';
import { facilitiesService } from '../../../services/api';
import type { RoomCreate, RoomUpdate } from '../../../services/facilitiesServices';
import type { Room } from '../types';
import { enumLabel, ZONE_CLASSIFICATION_COLORS } from '../types';
import { inputCls, labelCls, MAX_ROOM_NESTING_DEPTH, ROOM_TYPE_OPTIONS, ZONE_OPTIONS } from '../constants';
import type { RoomNode } from '../roomTree';
import { buildRoomTree, collectSubtreeIds, orderRoomsByHierarchy } from '../roomTree';
import { blankToNull, numberOrNull } from '../../../utils/formValues';
import { getErrorMessage } from '../../../utils/errorHandling';
import { formatNumber } from '../../../utils/dateFormatting';
import { FIELD_ERROR_CLASS, FormField } from '../../../components/ux/FormField';
import { placeApiError, useFieldErrors, type FieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { firstRefused, saveExceptRefused } from '../../../utils/saveExceptRefused';
import { useAuthStore } from '../../../stores/authStore';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

interface Props {
  facilityId: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

/**
 * Height of a room's subtree, counting the room itself as 1 — a room with one
 * level of sub-rooms has height 2. Mirrors `_room_descendants` in
 * `backend/app/services/facilities_service.py`, which is the authority.
 */
function subtreeHeight(rooms: Room[], roomId: string): number {
  const childrenByParent = new Map<string, string[]>();
  for (const room of rooms) {
    // Self-parenting is rejected by the API, but corrupt data must not loop.
    if (!room.parentRoomId || room.parentRoomId === room.id) continue;
    const siblings = childrenByParent.get(room.parentRoomId);
    if (siblings) {
      siblings.push(room.id);
    } else {
      childrenByParent.set(room.parentRoomId, [room.id]);
    }
  }

  let height = 1;
  const seen = new Set<string>([roomId]);
  let frontier = [roomId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const childId of childrenByParent.get(id) ?? []) {
        if (seen.has(childId)) continue;
        seen.add(childId);
        next.push(childId);
      }
    }
    if (next.length === 0) break;
    height += 1;
    frontier = next;
  }
  return height;
}

const emptyForm = {
  name: '',
  room_number: '',
  floor: '',
  room_type: 'other',
  zone_classification: 'unclassified',
  capacity: '',
  square_footage: '',
  description: '',
  equipment: '',
  parent_room_id: '',
};
type RoomForm = typeof emptyForm;
type RoomField = Exclude<keyof RoomForm, 'equipment'>;

// Ordered as on screen, so the first refusal takes focus. Limits mirror
// FacilityRoomBase.
const ROOM_FIELDS: FieldSpecs<RoomField> = {
  name: { id: 'room-name', label: 'Name' },
  room_number: { id: 'room-number', label: 'Room number' },
  parent_room_id: { id: 'room-parent', label: 'Located inside' },
  room_type: { id: 'room-type', label: 'Type' },
  zone_classification: { id: 'room-zone', label: 'Zone' },
  floor: { id: 'room-floor', label: 'Floor' },
  capacity: { id: 'room-capacity', label: 'Capacity' },
  square_footage: { id: 'room-sqft', label: 'Sq. footage' },
  description: { id: 'room-description', label: 'Description' },
};
const ROOM_ORDER = Object.keys(ROOM_FIELDS) as RoomField[];
const ROOM_LIMITS = { name: 200, room_number: 50 } as const;

/** Whole-number checks the schema makes, said on the field before sending. */
function numberProblem(text: string, min: number | null): string | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isInteger(n) || (min != null && n < min))
    return min != null
      ? `Enter a whole number, ${min} or more, or leave it empty.`
      : 'Enter a whole number, or leave it empty.';
  return null;
}

export default function RoomsSection({ facilityId, canCreate, canEdit, canDelete }: Props) {
  const { confirm } = useConfirm();
  // The rights the page itself asks for (its route in ../routes.tsx), of those
  // that show a room's code or let its tag be written.
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const canPrintCodes = ['locations.manage', 'facilities.manage', 'locations.manage_nfc_tags'].some((p) =>
    checkPermission(p)
  );
  const [rooms, setRooms] = useState<Room[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [qrRoomId, setQrRoomId] = useState<string | null>(null);
  const [copiedRoomId, setCopiedRoomId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [formData, setFormData] = useState<RoomForm>(emptyForm);
  // What the form held when it opened (or last saved), so Cancel asks before
  // throwing typed changes away (forms review F-6).
  const [baseline, setBaseline] = useState<RoomForm>(emptyForm);
  const roomErrors = useFieldErrors(ROOM_FIELDS);
  const set = (patch: Partial<RoomForm>) => {
    setFormData((p) => ({ ...p, ...patch }));
    for (const key of Object.keys(patch)) roomErrors.setError(key as RoomField, null);
  };

  const loadRooms = useCallback(async () => {
    setIsLoading(true);
    try {
      // Nested rooms are returned in the same flat list, so the request has to
      // cover the whole facility or the tree loses branches.
      const data = await facilitiesService.getRooms({ facility_id: facilityId, limit: 500 });
      setRooms(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, [facilityId]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const tree = useMemo(() => buildRoomTree(rooms), [rooms]);

  /**
   * Rooms that may hold the one being edited: everything in the facility
   * except the room itself and its own sub-rooms (which would make a cycle),
   * and except rooms deep enough that nesting the edited room's whole subtree
   * under them would breach the depth cap.
   */
  const parentOptions = useMemo(() => {
    const excluded = editingRoom ? collectSubtreeIds(rooms, editingRoom.id) : new Set<string>();
    // The backend (_assert_parent_room_valid) rejects when
    //   parent_depth + subtree_height > MAX_ROOM_NESTING_DEPTH
    // with a 1-based parent_depth (a top-level room is depth 1) and
    // subtree_height counting the moved room itself as 1. node.depth here is
    // 0-based, so a candidate is offered iff
    //   (node.depth + 1) + movedSubtreeHeight <= MAX_ROOM_NESTING_DEPTH.
    // On create there is no subtree yet (height 1), which reduces to the
    // node.depth + 2 <= cap check used for the "add a room inside" button.
    const movedSubtreeHeight = editingRoom ? subtreeHeight(rooms, editingRoom.id) : 1;
    return orderRoomsByHierarchy(rooms).filter(
      (node) => !excluded.has(node.room.id) && node.depth + 1 + movedSubtreeHeight <= MAX_ROOM_NESTING_DEPTH
    );
  }, [rooms, editingRoom]);

  const resetForm = () => {
    setFormData(emptyForm);
    setBaseline(emptyForm);
    roomErrors.clear();
    setEditingRoom(null);
    setShowForm(false);
  };
  const isDirty = showForm && JSON.stringify(formData) !== JSON.stringify(baseline);
  const requestCancel = useDiscardGuard({ isDirty, onClose: resetForm });

  // The form is shared, so opening another room replaces what is typed in it.
  const mayReplaceForm = async () =>
    !isDirty ||
    (await confirm({
      title: 'Discard your changes?',
      message: 'What you entered in this form has not been saved. Opening another room will lose it.',
      confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing',
      variant: 'warning',
    }));

  const openCreate = async (parentRoomId = '') => {
    if (!(await mayReplaceForm())) return;
    setEditingRoom(null);
    const seeded = { ...emptyForm, parent_room_id: parentRoomId };
    setFormData(seeded);
    setBaseline(seeded);
    roomErrors.clear();
    setShowForm(true);
  };

  const openEdit = async (room: Room) => {
    if (!(await mayReplaceForm())) return;
    setEditingRoom(room);
    const seeded: RoomForm = {
      name: room.name || '',
      room_number: room.roomNumber || '',
      floor: room.floor != null ? String(room.floor) : '',
      room_type: room.roomType || 'other',
      zone_classification: room.zoneClassification || 'unclassified',
      capacity: room.capacity != null ? String(room.capacity) : '',
      square_footage: room.squareFootage != null ? String(room.squareFootage) : '',
      description: room.description || '',
      equipment: room.equipment || '',
      parent_room_id: room.parentRoomId || '',
    };
    setFormData(seeded);
    setBaseline(seeded);
    roomErrors.clear();
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    // Named on the field rather than in a toast that vanished (forms review F-3).
    const problems: FieldErrors<RoomField> = {};
    if (!formData.name.trim()) problems.name = 'Enter a name for the room.';
    const floor = numberProblem(formData.floor, null);
    if (floor) problems.floor = floor;
    const capacity = numberProblem(formData.capacity, 0);
    if (capacity) problems.capacity = capacity;
    const sqft = numberProblem(formData.square_footage, 0);
    if (sqft) problems.square_footage = sqft;
    roomErrors.setFormError(null);
    roomErrors.setErrors(problems);
    // A new room is not added until every field is fixed; an edit saves the
    // rest and keeps a refused field's stored value (owner rule, 2026-11-05).
    if (!editingRoom && Object.keys(problems).length > 0) {
      roomErrors.focusFirst(problems);
      return;
    }
    setIsSaving(true);
    try {
      if (editingRoom) {
        // Update: send every field the form owns, with an explicit null for
        // the blank ones, or clearing a field silently does nothing.
        const payload: RoomUpdate = {
          name: formData.name.trim(),
          room_type: formData.room_type,
          zone_classification: formData.zone_classification,
          parent_room_id: blankToNull(formData.parent_room_id),
          room_number: blankToNull(formData.room_number),
          floor: numberOrNull(formData.floor),
          capacity: numberOrNull(formData.capacity),
          square_footage: numberOrNull(formData.square_footage),
          description: blankToNull(formData.description),
          equipment: blankToNull(formData.equipment),
        };
        const { refused } = await saveExceptRefused<RoomField, unknown>({
          payload: { ...payload },
          refused: problems,
          send: (body) => facilitiesService.updateRoom(editingRoom.id, body),
          place: (err) => placeApiError(ROOM_FIELDS, err),
        });
        const first = firstRefused(ROOM_ORDER, refused);
        if (first) {
          // The tree refreshes behind the form, which stays open with the
          // refused field flagged; only that field still counts as unsaved.
          void loadRooms();
          roomErrors.setErrors(refused);
          roomErrors.setFormError(
            `Room saved, except ${ROOM_FIELDS[first].label.toLowerCase()}. Fix it and save again.`
          );
          roomErrors.focusFirst(refused);
          const keep = Object.fromEntries(Object.keys(refused).map((k) => [k, baseline[k as RoomField]]));
          setBaseline({ ...formData, ...keep });
          return;
        }
        toast.success('Room updated');
      } else {
        // Create: omit the blanks so "" never reaches a Pydantic validator.
        const payload: RoomCreate = {
          facility_id: facilityId,
          name: formData.name.trim(),
          room_type: formData.room_type,
          zone_classification: formData.zone_classification,
        };
        if (formData.parent_room_id) payload.parent_room_id = formData.parent_room_id;
        if (formData.room_number.trim()) payload.room_number = formData.room_number.trim();
        if (formData.floor) payload.floor = Number(formData.floor);
        if (formData.capacity) payload.capacity = Number(formData.capacity);
        if (formData.square_footage) payload.square_footage = Number(formData.square_footage);
        if (formData.description.trim()) payload.description = formData.description.trim();
        if (formData.equipment.trim()) payload.equipment = formData.equipment.trim();
        await facilitiesService.createRoom(payload);
        toast.success('Room added');
      }
      resetForm();
      void loadRooms();
    } catch (err: unknown) {
      // A refused field is flagged on that field (forms review F-2). Nesting
      // rejections ("a room cannot be placed inside one of its own sub-rooms")
      // name no field, and are said in the form so the reason stays readable.
      const placed = roomErrors.setFromApiError(err, 'Failed to save room');
      roomErrors.focusFirst(placed);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyKioskUrl = async (room: Room) => {
    const kioskUrl = `${window.location.origin}/display/${room.displayCode}`;
    try {
      await copyToClipboard(kioskUrl);
      setCopiedRoomId(room.id);
      toast.success('Kiosk URL copied');
      setTimeout(() => setCopiedRoomId(null), 2000);
    } catch {
      toast.error('Failed to copy URL');
    }
  };

  const handleDelete = async (node: RoomNode) => {
    // Direct children, not the whole subtree. The backend re-parents only the
    // rooms whose parent is this one (`WHERE parent_room_id = room_id`), so a
    // grandchild keeps its own parent and moves up inside that subtree rather
    // than one level on its own. Counting descendants overstated what happens:
    // deleting a room with two sub-rooms and one grandchild promised that "3
    // sub-rooms will move up a level" when 2 do -- and contradicted the row
    // badge directly above it, which has always shown the direct count.
    const nested = node.children.length;
    // Sub-rooms survive: the backend re-parents them onto this room's parent.
    // The room's location follows the shared location rule (`delete_room` ->
    // `LocationService.remove_location`): deleted when nothing uses it,
    // otherwise deactivated so events, templates and apparatus keep it.
    const subRooms = nested
      ? ` Its ${nested === 1 ? 'sub-room' : `${nested} sub-rooms`} will move up a level rather than be deleted.`
      : '';
    const message = `Delete "${node.room.name}"?${subRooms} Its location is deleted too — or, if events, event templates or apparatus still use it, deactivated and kept for them, so they do not lose where they were. This cannot be undone.`;
    if (
      !(await confirm({
        title: 'Delete room',
        message,
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    try {
      await facilitiesService.deleteRoom(node.room.id);
      toast.success('Room deleted');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete room'));
    } finally {
      void loadRooms();
    }
  };

  const renderNode = (node: RoomNode) => {
    const { room } = node;
    const nested = node.children.length;
    const canNestDeeper = node.depth + 2 <= MAX_ROOM_NESTING_DEPTH;

    return (
      <div key={room.id}>
        <div className="bg-theme-surface-hover/30 rounded-lg p-3">
          <div className="group flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              {node.depth > 0 ? (
                <CornerDownRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <DoorOpen className="text-theme-text-muted h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-theme-text-primary text-sm font-medium">
                  {room.name}
                  {room.roomNumber ? ` (#${room.roomNumber})` : ''}
                </p>
                <div className="text-theme-text-muted flex flex-wrap items-center gap-2 text-xs">
                  <span>{enumLabel(room.roomType)}</span>
                  {room.floor != null && <span>Floor {room.floor}</span>}
                  {room.capacity != null && <span>Capacity {room.capacity}</span>}
                  {room.squareFootage != null && <span>{formatNumber(room.squareFootage)} sq ft</span>}
                  {nested > 0 && <span>{nested === 1 ? '1 sub-room' : `${nested} sub-rooms`}</span>}
                  {room.zoneClassification && room.zoneClassification !== 'unclassified' && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                        ZONE_CLASSIFICATION_COLORS[room.zoneClassification] || ''
                      }`}
                    >
                      {enumLabel(room.zoneClassification)} Zone
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {/* An inactive room's linked Location is inactive too, and the
                  public display lookup refuses inactive locations — a QR
                  for it would scan to "Display not found" */}
              {room.displayCode && room.isActive !== false && (
                <button
                  onClick={() => setQrRoomId((prev) => (prev === room.id ? null : room.id))}
                  className="text-theme-text-muted touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-lg p-1.5 transition-colors hover:text-blue-500"
                  aria-label={`Toggle QR code for ${room.name}`}
                  title="Show check-in QR code"
                >
                  <QrCode className="h-3.5 w-3.5" />
                </button>
              )}
              {(canCreate || canEdit || canDelete) && (
                <div className="flex items-center gap-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100">
                  {canCreate && canNestDeeper && (
                    <button
                      onClick={() => void openCreate(room.id)}
                      className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch-target-phone rounded-lg p-1.5 transition-colors"
                      aria-label={`Add a room inside ${room.name}`}
                      title="Add a room inside this one"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canEdit && (
                    <button
                      onClick={() => void openEdit(room)}
                      className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover touch-target-phone rounded-lg p-1.5 transition-colors"
                      aria-label={`Edit room ${room.name}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canDelete && (
                    <button
                      onClick={() => {
                        void handleDelete(node);
                      }}
                      className="text-theme-text-muted touch-target-phone rounded-lg p-1.5 transition-colors hover:bg-red-500/10 hover:text-red-500"
                      aria-label={`Delete room ${room.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          {qrRoomId === room.id && room.displayCode && room.isActive !== false && (
            <div className="border-theme-surface-border mt-3 flex flex-col items-center gap-2 rounded-lg border bg-white p-3">
              {/* bg-white intentional for QR code readability */}
              <QRCodeSVG
                value={`${window.location.origin}/display/${room.displayCode}`}
                size={140}
                level="H"
                includeMargin
              />
              <p className="text-center font-mono text-[10px] break-all text-gray-600">
                {`${window.location.origin}/display/${room.displayCode}`}
              </p>
              <button
                onClick={() => {
                  void handleCopyKioskUrl(room);
                }}
                className="touch:min-h-11 flex items-center gap-1.5 text-xs text-gray-600 transition-colors hover:text-blue-500"
              >
                {copiedRoomId === room.id ? (
                  <Check className="h-3 w-3 text-green-500" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                Copy kiosk URL
              </button>
            </div>
          )}
        </div>
        {node.children.length > 0 && (
          <div className="border-theme-surface-border mt-2 ml-3 space-y-2 border-l pl-3 sm:ml-5 sm:pl-4">
            {node.children.map(renderNode)}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="card">
      <div className="border-theme-surface-border flex items-center justify-between border-b p-4">
        <h2 className="text-theme-text-primary text-sm font-semibold">
          Rooms {!isLoading && !loadError && `(${rooms.length})`}
        </h2>
        <div className="flex items-center gap-1">
          {/* Rooms sync to Locations with kiosk display codes — the QR
              directory is where those codes can be viewed and printed */}
          {canPrintCodes && (
            <Link
              to="/locations/qr-codes"
              className="text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-surface-hover touch:min-h-11 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors"
            >
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" /> Check-In QR Codes
            </Link>
          )}
          {canCreate && (
            <button
              onClick={() => void openCreate()}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
            >
              <Plus className="h-3.5 w-3.5" /> Add Room
            </button>
          )}
        </div>
      </div>

      <div className="p-4">
        {/* Add/Edit Form */}
        {showForm && (editingRoom ? canEdit : canCreate) && (
          <form
            onSubmit={(e) => void handleSave(e)}
            noValidate
            className="bg-theme-surface-hover/50 mb-5 space-y-3 rounded-lg p-4"
          >
            <h3 className="text-theme-text-primary text-sm font-medium">{editingRoom ? 'Edit Room' : 'Add Room'}</h3>
            {roomErrors.formError && (
              <p role="alert" className={`text-sm ${FIELD_ERROR_CLASS}`}>
                {roomErrors.formError}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <FormField
                id={ROOM_FIELDS.name.id}
                label="Name"
                required
                error={roomErrors.errors.name}
                labelClassName={labelCls}
                maxLength={ROOM_LIMITS.name}
                count={formData.name.length}
              >
                {(field) => (
                  <input
                    {...field}
                    type="text"
                    value={formData.name}
                    onChange={(e) => set({ name: e.target.value })}
                    placeholder="e.g., Engine Bay 1"
                    className={inputCls}
                    autoFocus
                  />
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.room_number.id}
                label="Room Number"
                error={roomErrors.errors.room_number}
                labelClassName={labelCls}
                maxLength={ROOM_LIMITS.room_number}
                count={formData.room_number.length}
              >
                {(field) => (
                  <input
                    {...field}
                    type="text"
                    value={formData.room_number}
                    onChange={(e) => set({ room_number: e.target.value })}
                    placeholder="e.g., 101"
                    className={inputCls}
                  />
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.parent_room_id.id}
                label="Located Inside"
                error={roomErrors.errors.parent_room_id}
                labelClassName={labelCls}
              >
                {(field) => (
                  <select
                    {...field}
                    value={formData.parent_room_id}
                    onChange={(e) => set({ parent_room_id: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">Facility (top level)</option>
                    {parentOptions.map((node) => (
                      <option key={node.room.id} value={node.room.id}>
                        {/* Non-breaking spaces: a select collapses ordinary option indentation */}
                        {`${'  '.repeat(node.depth)}${node.room.name}`}
                        {node.room.roomNumber ? ` (#${node.room.roomNumber})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.room_type.id}
                label="Type"
                error={roomErrors.errors.room_type}
                labelClassName={labelCls}
              >
                {(field) => (
                  <select
                    {...field}
                    value={formData.room_type}
                    onChange={(e) => set({ room_type: e.target.value })}
                    className={inputCls}
                  >
                    {ROOM_TYPE_OPTIONS.map((rt) => (
                      <option key={rt} value={rt}>
                        {enumLabel(rt)}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.zone_classification.id}
                label="Zone"
                error={roomErrors.errors.zone_classification}
                labelClassName={labelCls}
              >
                {(field) => (
                  <select
                    {...field}
                    value={formData.zone_classification}
                    onChange={(e) => set({ zone_classification: e.target.value })}
                    className={inputCls}
                  >
                    {ZONE_OPTIONS.map((z) => (
                      <option key={z} value={z}>
                        {enumLabel(z)}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.floor.id}
                label="Floor"
                error={roomErrors.errors.floor}
                labelClassName={labelCls}
              >
                {(field) => (
                  <input
                    {...field}
                    type="number"
                    step={1}
                    value={formData.floor}
                    onChange={(e) => set({ floor: e.target.value })}
                    placeholder="1"
                    className={inputCls}
                  />
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.capacity.id}
                label="Capacity"
                error={roomErrors.errors.capacity}
                labelClassName={labelCls}
              >
                {(field) => (
                  <input
                    inputMode="numeric"
                    {...field}
                    type="number"
                    step={1}
                    min={0}
                    value={formData.capacity}
                    onChange={(e) => set({ capacity: e.target.value })}
                    className={inputCls}
                  />
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.square_footage.id}
                label="Sq. Footage"
                error={roomErrors.errors.square_footage}
                labelClassName={labelCls}
              >
                {(field) => (
                  <input
                    inputMode="numeric"
                    {...field}
                    type="number"
                    step={1}
                    min={0}
                    value={formData.square_footage}
                    onChange={(e) => set({ square_footage: e.target.value })}
                    className={inputCls}
                  />
                )}
              </FormField>
              <FormField
                id={ROOM_FIELDS.description.id}
                label="Description"
                error={roomErrors.errors.description}
                labelClassName={labelCls}
                className="col-span-2"
              >
                {(field) => (
                  <input
                    {...field}
                    type="text"
                    value={formData.description}
                    onChange={(e) => set({ description: e.target.value })}
                    className={inputCls}
                  />
                )}
              </FormField>
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                disabled={isSaving}
                className="btn-primary flex items-center gap-1.5 px-3 py-1.5 text-xs"
              >
                {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {editingRoom ? 'Save Changes' : 'Save Room'}
              </button>
              <button
                type="button"
                onClick={requestCancel}
                className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 px-3 py-1.5 text-xs transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Rooms List */}
        {isLoading ? (
          <div className="flex justify-center py-8" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
          </div>
        ) : loadError ? (
          <LoadFailedNotice message="Failed to load rooms." onRetry={() => void loadRooms()} />
        ) : rooms.length === 0 ? (
          <div className="py-8 text-center">
            <DoorOpen className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
            <p className="text-theme-text-muted text-sm">No rooms added yet.</p>
          </div>
        ) : (
          <div className="space-y-2">{tree.map(renderNode)}</div>
        )}
      </div>
    </div>
  );
}
