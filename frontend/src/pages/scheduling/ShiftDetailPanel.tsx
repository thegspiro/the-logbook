/**
 * Shift Detail Panel
 *
 * Centred modal showing full details of a shift: crew roster,
 * open positions, attendance, and notes.
 *
 * When a shift is assigned to an apparatus with defined positions,
 * a "crew board" shows each position as a slot (filled or open)
 * so members can sign up for specific seats on the vehicle.
 *
 * Admins can edit shift details, delete shifts, and assign members
 * via a searchable member dropdown.
 */

import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import { DialogPortal } from '../../components/DialogPortal';
import { DialogPanel } from '../../components/ux/DialogPanel';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useEligiblePositions } from '../../hooks/useEligiblePositions';
import {
  effectiveLateSignupUntil,
  memberSignupClosedReason,
  outreachTitle,
  rosterLocked,
  seatLayout,
  shiftNoun,
  shiftNounTitle,
  shiftOfficerLabel,
  signupClosedReason,
  shiftEndInstant,
} from '../../modules/scheduling/utils/shiftBoard';
import { useSignupWindow } from '../../modules/scheduling/hooks/useSignupWindow';
import {
  X,
  Users,
  Clock,
  MapPin,
  Truck,
  UserPlus,
  Check,
  XCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  Pencil,
  Trash2,
  Save,
  Palette,
  FileText,
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  Info,
  LogIn,
  LogOut,
  QrCode,
  UserMinus,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import OutreachRoleSignup from '../../modules/scheduling/components/OutreachRoleSignup';
import OutreachTag from '../../modules/scheduling/components/OutreachTag';
import ApparatusUnavailableNotice from '../../modules/scheduling/components/ApparatusUnavailableNotice';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import { trainingProgramService } from '../../services/trainingServices';
import type { ShiftRecord, PlatoonRosterEntry, TrainingSeatRequest } from '../../modules/scheduling/services/api';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import type { Assignment } from '../../types/scheduling';
import { isShiftCheckCompleted, type ShiftCheckSummary } from '../../modules/inventory/types/equipmentCheck';
import { useAuthStore } from '../../stores/authStore';
import ShiftPreShiftWorkSection from '../../modules/scheduling/components/ShiftPreShiftWorkSection';
import { useTimezone } from '../../hooks/useTimezone';
import {
  addCalendarDays,
  calendarDaysBetween,
  formatCalendarDate,
  formatTime,
  getTodayLocalDate,
  formatDateCustom,
  localToUTC,
} from '../../utils/dateFormatting';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { stillRequired } from '../../utils/outreachRoles';
import { blankToNull } from '../../utils/formValues';
import { formatHours } from '../../utils/hoursFormatting';
import { DriverBlockedDialog } from './DriverBlockedDialog';
import { DRIVER_NOT_QUALIFIED_CODE, SEAT_NOT_GRANTED_CODE, SEAT_REQUIREMENT_NOT_MET_CODE } from '../../constants/enums';
import { medicalScreeningService } from '../../modules/medical-screening/services/api';
import type { DutyClearance } from '../../modules/medical-screening/types';
import { SeatClearanceBadge } from './SeatClearanceBadge';
import { useEnabledModules } from '../../hooks/useEnabledModules';
import { PromptDialog } from '../../components/ux/PromptDialog';
import { POSITION_LABELS, AssignmentStatus, ShiftDutyType } from '../../constants/enums';
import { ASSIGNMENT_STATUS_COLORS } from '../../constants/statusColors';
import { lateCheckOutMessage } from '../../modules/scheduling/utils/lateCheckOut';
import { positionLabel, shiftSeatLabel } from '../../modules/scheduling/utils/positionLabels';
import { endsNextDay, extraTourDaysOf } from '../../modules/scheduling/utils/shiftSpan';
import { NfcTagWriter } from '../../components/nfc/NfcTagWriter';
import { PrintDocumentButton } from '../../components/PrintDocumentButton';
import { StationDocument } from '../../services/stationDocumentService';
import { buildShiftCheckInUrl } from '../../constants/nfc';
import { PositionListEditor } from '../../modules/scheduling/components/PositionListEditor';
import { BUILTIN_POSITIONS } from '../../modules/scheduling/types/shiftSettings';
import TimeQuarterHour from '../../components/ux/TimeQuarterHour';
import { SkeletonText } from '../../components/ux/Skeleton';
import { AssignmentActions } from './AssignmentActions';
import { PositionEditor } from './PositionEditor';
import { CrewBoardSlot } from './CrewBoardSlot';
import { TrainingSeatsSection } from './TrainingSeatsSection';
import { ShiftCallsSection } from './ShiftCallsSection';
import { shiftLoadToastId } from './shiftLoadToast';
import { ShiftCloseoutWizard } from './ShiftCloseoutWizard';
import TraineeReportGate, { type TraineeReportGateState } from '../../modules/scheduling/components/TraineeReportGate';
import { displayNameOf } from '../../utils/memberName';
import { useConfirm } from '../../contexts/ConfirmContext';

interface ShiftDetailPanelProps {
  shift: ShiftRecord;
  onClose: () => void;
  onRefresh?: () => void;
}

/**
 * How long an officer may reopen signup for, in one tap.
 *
 * Short by design: this is the crew that turned up one short, not a way to
 * leave a shift open all evening. Anything longer is records work, which a
 * scheduling admin does without an override.
 */
const LATE_SIGNUP_MINUTES = [15, 30, 60] as const;

/** The refusals on assigning a member that a scheduling manager may override. */
type SeatOverrideKind = 'seat' | 'clearance';

export const ShiftDetailPanel: React.FC<ShiftDetailPanelProps> = ({ shift: initialShift, onClose, onRefresh }) => {
  /**
   * Which side of the header layout we are on — see the close button below.
   *
   * A media query rather than a Tailwind variant because this decides *where in
   * the DOM* the close button goes, and DOM order is focus order. `hidden`
   * variants cannot do it: rendering the button twice puts two "Close panel"
   * controls in the accessibility tree, which is the trade `useMediaQuery`
   * exists to avoid.
   */
  const isWideHeader = useMediaQuery('(min-width: 640px)');

  /**
   * Carry focus across the remount that crossing 640px causes.
   *
   * The two placements are different positions in the tree, so React mounts a
   * new button rather than moving the old one — a `key` cannot change that
   * across different parents. If the outgoing button held focus, focus falls to
   * `document.body`, and `useFocusTrap` only intercepts Tab while
   * `document.activeElement` is its first or last focusable element: from
   * `body` it intercepts nothing and the next Tab leaves the dialog for the
   * page behind it. Rotating a phone from portrait to landscape crosses this
   * breakpoint (390 -> 844).
   *
   * Ownership is tracked by the button's own focus/blur rather than read off
   * `document.activeElement` in an effect cleanup: React detaches the ref and
   * removes the node in the same mutation phase, so by the time a cleanup runs
   * there is nothing left to compare against. Removing a focused element fires
   * no blur event, so the flag survives the unmount — which is exactly the case
   * being recovered — while a real blur (the user moving to another control)
   * clears it and correctly suppresses the restore.
   *
   * A layout effect rather than a passive one, so the restore lands before
   * paint and no frame is drawn with focus on the body.
   */
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const closeHadFocus = useRef(false);

  useLayoutEffect(() => {
    if (!closeHadFocus.current) return;
    // Only reclaim focus the remount dropped; anything else has a better claim.
    if (document.activeElement !== document.body) return;
    closeRef.current?.focus();
  }, [isWideHeader]);

  const navigate = useNavigate();
  const { user, checkPermission } = useAuthStore();
  const tz = useTimezone();
  const signupWindow = useSignupWindow();
  const canManage = checkPermission('scheduling.manage');
  // A shared station does not cancel or delete a shift; the server refuses both.
  const atStation = Boolean(user?.station);
  // Only the medical screening people see who is cleared for a seat (owner
  // decision, 2026-12-14); for anyone else nothing is fetched at all. A
  // department without the module has no clearance to show, and its gated
  // endpoints refuse even an administrator whose wildcard grant passes the
  // permission check, which would otherwise read as a failed load.
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const canViewClearance =
    checkPermission('medical_screening.view') && !modulesLoading && isModuleOn('medical_screening');
  const {
    shiftApparatus: apparatusList,
    loadShiftApparatus,
    members: memberOptions,
    loadMembers,
    platoonsEnabled,
    requireEndOfShiftChecks,
    callTrackingMode,
    loadSettings,
    settingsLoaded,
  } = useSchedulingStore();
  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const [shift, setShift] = useState(initialShift);
  // An outreach sheet is an event to the people on it, with a lead rather
  // than a shift officer; a duty shift's wording is unchanged.
  const noun = shiftNoun(shift);
  const Noun = shiftNounTitle(shift);
  const officerLabel = shiftOfficerLabel(shift);
  // The named on-duty officer of this shift may manage its crew, attendance,
  // calls, and closeout even without a department-wide scheduling grant
  // (mirrors the backend's per-shift authority). Editing/deleting the shift
  // record itself still requires scheduling.manage. A suspended officer who may
  // sign in (the only signed-in account that is not active) is officer of
  // nothing until the suspension ends, as the server holds.
  const isShiftOfficer = !!(
    shift.shift_officer_id &&
    user?.id &&
    user.is_active !== false &&
    String(shift.shift_officer_id) === String(user.id)
  );
  // Not `|| canManage`: creating, editing and removing an assignment require
  // scheduling.assign or being the shift officer, and scheduling.manage implies
  // neither, so a manage-only officer was offered a form the server refused.
  // The outreach manager's grant reaches a community outreach signup sheet and
  // no other shift, which is the same line the server draws.
  const canAssignThisSheet = shift.is_outreach === true && checkPermission('scheduling.assign_outreach');
  const canAssign = checkPermission('scheduling.assign') || isShiftOfficer || canAssignThisSheet;
  // A training slot starts a trainee report at close-out, which the sheet
  // grant does not reach: the server refuses it from a caller it admitted by
  // that grant alone, so the option is not offered to them either.
  const canMarkTrainingSlot = checkPermission('scheduling.assign') || isShiftOfficer;
  // Filling the roster is not fitting out the rig: the officer who prints the
  // QR card may still not be the one who mounts the truck's NFC tag.
  const canWriteApparatusTags = checkPermission('apparatus.manage_nfc_tags');
  const canManageShift = canManage || isShiftOfficer;
  const isCancelled = shift.status === 'cancelled';
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  // Assignment id -> clearance, for members in seats that need medical
  // clearance. 'failed' is said aloud: no badge must not read as "everyone is
  // cleared" when the answer simply did not arrive.
  //
  // Clearance is graded on the shift's date, so the date is part of what an
  // answer was for; an answer for another crew or date is shown as nothing
  // until the new one arrives, never as the old badges.
  const [clearanceLoad, setClearanceLoad] = useState<{
    key: string;
    seats: Record<string, DutyClearance> | 'failed';
  } | null>(null);
  const clearanceKey = [
    shift.id,
    shift.shift_date,
    ...assignments.map((a) => `${a.id}:${a.user_id}:${a.position}:${a.status}`),
  ].join('|');
  useEffect(() => {
    if (!canViewClearance || isCancelled) return undefined;
    let cancelled = false;
    medicalScreeningService
      .getShiftClearance(shift.id)
      .then((result) => {
        if (cancelled) return;
        setClearanceLoad({
          key: clearanceKey,
          seats: Object.fromEntries(result.seats.map((seat) => [seat.assignment_id, seat.state])),
        });
      })
      .catch(() => {
        if (!cancelled) setClearanceLoad({ key: clearanceKey, seats: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [canViewClearance, isCancelled, shift.id, clearanceKey]);
  const seatClearance = clearanceLoad?.key === clearanceKey ? clearanceLoad.seats : {};
  const clearanceOf = (assignmentId: string): DutyClearance | undefined =>
    seatClearance === 'failed' ? undefined : seatClearance[assignmentId];
  const [showEquipmentChecks, setShowEquipmentChecks] = useState(false);
  const [equipmentCheckSummaries, setEquipmentCheckSummaries] = useState<ShiftCheckSummary[]>([]);
  // Distinct from an empty list, and that distinction is the whole point. The
  // checklist endpoint wants `inventory.check_view` or `inventory.check_submit`,
  // neither of which `scheduling.manage` implies, so it refuses an ordinary
  // scheduling officer — and `[]` reads as "nothing outstanding", which hides
  // both the warning and the override while the server refuses every finalize.
  const [checksUnknown, setChecksUnknown] = useState(false);
  const [platoonRoster, setPlatoonRoster] = useState<PlatoonRosterEntry[]>([]);

  /** Extract HH:MM from an ISO datetime or time string in the user's local timezone. */
  const toTimeValue = (v?: string | null): string => {
    if (!v) return '';
    // If it contains 'T', it's an ISO datetime — convert to local timezone
    if (v.includes('T')) {
      const date = new Date(v);
      if (isNaN(date.getTime())) return '';
      const parts = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        ...(tz ? { timeZone: tz } : {}),
      }).formatToParts(date);
      const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
      const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
      return `${hour}:${minute}`;
    }
    // Already HH:MM or HH:MM:SS
    return v.slice(0, 5);
  };

  // Edit state
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState({
    shift_date: shift.shift_date,
    start_time: toTimeValue(shift.start_time),
    end_time: toTimeValue(shift.end_time),
    extra_days: extraTourDaysOf(shift.start_time, shift.end_time, tz),
    apparatus_id: shift.apparatus_id || '',
    color: shift.color || '',
    notes: shift.notes || '',
    shift_officer_id: shift.shift_officer_id || '',
    positions: shift.positions ?? [],
    min_staffing: shift.min_staffing != null ? String(shift.min_staffing) : '',
  });
  // Async operation flags — grouped to reduce useState count
  const [pending, setPending] = useState({
    saving: false,
    deleting: false,
    finalizing: false,
    signingUp: false,
    withdrawing: false,
    confirming: false,
    declining: false,
    removing: false,
    updatingPosition: false,
    savingNotes: false,
    assigning: false,
    loadingMembers: false,
    bulkAssigning: false,
    assigningRoster: false,
    lateSignup: false,
  });
  const setPendingFlag = useCallback(
    (key: keyof typeof pending, value: boolean) => setPending((prev) => ({ ...prev, [key]: value })),
    []
  );

  // Attendance check-in/check-out state
  const [myAttendance, setMyAttendance] = useState<{
    checked_in_at?: string;
    checked_out_at?: string;
    duration_minutes?: number;
  } | null>(null);
  // The server shows attendance to the shift's crew, its officer and scheduling
  // administrators. Anyone else, and a load that failed, must not read an
  // empty list as "nobody checked in".
  const [attendanceKnown, setAttendanceKnown] = useState(false);
  const [allAttendance, setAllAttendance] = useState<
    import('../../modules/scheduling/services/api').ShiftAttendanceRecord[]
  >([]);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [showQR, setShowQR] = useState(false);

  // Manual hours for members without attendance (used during finalization)
  const [manualHours, setManualHours] = useState<Record<string, string>>({});

  // Close-out state — pass-down handoff and the incomplete-checks override.
  const [passDownNotes, setPassDownNotes] = useState('');
  /** The notes a reopened shift already carries, shown so they can be edited. */
  const [savedPassDown, setSavedPassDown] = useState('');
  const [overrideChecks, setOverrideChecks] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [reportGate, setReportGate] = useState<TraineeReportGateState>({ blocked: false, override: false, reason: '' });
  const [handoff, setHandoff] = useState<{ shift_date: string | null; pass_down_notes: string } | null>(null);
  const [showReopenConfirm, setShowReopenConfirm] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  // UI visibility toggles
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const { confirm } = useConfirm();
  const [showFinalizeChecklist, setShowFinalizeChecklist] = useState(false);
  const showsCloseoutChecklist = showFinalizeChecklist && callTrackingMode !== 'count_only';
  useEffect(() => {
    if (!showsCloseoutChecklist) return;
    let cancelled = false;
    schedulingService
      .getCloseoutState(shift.id)
      .then((closeout) => {
        const saved = closeout.pass_down_notes ?? '';
        if (cancelled || !saved) return;
        setSavedPassDown(saved);
        setPassDownNotes((typed) => typed || saved);
      })
      // The box stays blank, and a blank is then not sent, so nothing is lost.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showsCloseoutChecklist, shift.id]);
  const [showAssignForm, setShowAssignForm] = useState(false);
  const [showBulkAssign, setShowBulkAssign] = useState(false);

  /**
   * The assign form renders at the foot of a dialog that is usually taller than
   * its own height cap, so pressing Assign appeared to do nothing at all: the
   * form was there, several screens down inside the panel's scroll container,
   * with nothing to say so. Bring it into view.
   */
  const assignFormRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!showAssignForm && !showBulkAssign) return;
    const node = assignFormRef.current;
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [showAssignForm, showBulkAssign]);

  // Signup state
  const [signupPosition, setSignupPosition] = useState('');

  // Inline editing state
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null);
  const [editingNotesValue, setEditingNotesValue] = useState('');

  // Assign state (admin) — position-first flow with member search
  const [assignForm, setAssignForm] = useState({
    user_id: '',
    position: '',
    is_training: false,
    training_program_id: '',
    training_evaluator_id: '',
  });
  // The role an officer seats somebody in on an outreach sheet; see isOutreachSheet.
  const [assignRole, setAssignRole] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [unavailableIds, setUnavailableIds] = useState<Set<string>>(new Set());
  // Members not cleared for a crew seat who may still take a training seat, so
  // whether they can be picked depends on the seat being filled.
  const [trainingSeatOnlyIds, setTrainingSeatOnlyIds] = useState<Set<string>>(new Set());
  // Members whose leave request covering this date is still undecided. They
  // stay assignable (it may be denied); the picker says so.
  const [leaveRequestedIds, setLeaveRequestedIds] = useState<Set<string>>(new Set());

  // Cancel-shift state
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // Training programs for the training-slot dropdown (loaded lazily when the
  // assign form is opened with the training option in view).
  const [trainingPrograms, setTrainingPrograms] = useState<{ id: string; name: string }[]>([]);

  // Bulk assignment state: selected user_id per seat, keyed by the seat's
  // index in the whole crew board. Not by position, or two open firefighter
  // seats would share one entry; and not by its place among the open seats,
  // or removing an earlier crew member while the form is open would slide a
  // choice onto a different position's row. The draft also records the
  // layout it was made against: editing the shift's positions renumbers every
  // seat after the change, so a draft from another layout is discarded.
  const [bulkDraft, setBulkDraft] = useState<{ layout: string; picks: Record<number, string> }>({
    layout: '',
    picks: {},
  });

  // The shift's own seats when it names any, as the calendar and the server's
  // seat checks read them; the apparatus's usual ones otherwise.
  const apparatusPositions = useMemo(
    () => (shift.positions?.length ? shift.positions : (shift.apparatus_positions ?? [])),
    [shift.positions, shift.apparatus_positions]
  );
  const hasApparatusPositions = apparatusPositions.length > 0;
  // A community outreach sheet's seats are all plain volunteer seats, and the
  // server refuses a signup that does not name the role (tour guide,
  // educator) the member will fill. Its signup goes through OutreachRoleSignup,
  // never the per-seat buttons, which name only a seat.
  const outreachRoles = useMemo(
    () => (shift.is_outreach ? (shift.outreach_roles ?? []) : []),
    [shift.is_outreach, shift.outreach_roles]
  );
  const isOutreachSheet = outreachRoles.length > 0;
  const openOutreachRoles = outreachRoles.filter((r) => r.remaining > 0);
  // A role that filled while the form was open falls back to the first one left.
  const assignOutreachRole = openOutreachRoles.find((r) => r.role === assignRole) ?? openOutreachRoles[0];

  // The seats that make this a training shift. A trainee never fills the seat
  // they are learning; the seat they do ride in is the server's `in_place_of`.
  const trainingSeats = useMemo(() => shift.training_positions ?? [], [shift.training_positions]);

  // Determine available position options based on apparatus. A training seat
  // is offered once however many of it the shift carries, after the crew's.
  const positionOptions: [string, string][] = useMemo(() => {
    // One option per position: a crew with two firefighter seats lists
    // Firefighter once, as the server assigns to a position, not a seat.
    const crewOptions: [string, string][] = hasApparatusPositions
      ? [...new Set(apparatusPositions.map(({ position: name }) => name))].map(
          (name) => [name, positionLabel(name)] as [string, string]
        )
      : Object.entries(POSITION_LABELS);
    const trainingOptions = [...new Set(trainingSeats.map((seat) => seat.seat))].map(
      (seat) => [seat, positionLabel(seat)] as [string, string]
    );
    return [...crewOptions, ...trainingOptions];
  }, [hasApparatusPositions, apparatusPositions, trainingSeats]);

  // Which seats on this shift this member may claim. The signup endpoint is
  // the gate; these buttons are only the affordance — so offering a seat the
  // server will refuse is what we are removing here, not adding a second rule.
  // The open subset, not the cleared one: a seat someone already holds is one
  // the server refuses, so offering it is exactly the affordance this is here
  // to remove.
  const {
    openPositions: eligiblePositions,
    loading: eligibilityLoading,
    error: eligibilityError,
    refetch: refetchEligibility,
  } = useEligiblePositions(shift.id);

  // The two ways of not knowing get opposite answers on purpose. While the
  // lookup is in flight we withhold the button rather than show one that
  // disappears under a thumb. If the lookup *failed* we offer it and let the
  // server decide: taking self-signup away from the whole department over a
  // network blip is the worse outcome, and the 403 explains itself.
  const canSignUpFor = useCallback(
    (position: string) => eligibilityError !== null || (!eligibilityLoading && eligiblePositions.includes(position)),
    [eligibilityError, eligibilityLoading, eligiblePositions]
  );

  const signupOptions = useMemo(
    () => positionOptions.filter(([value]) => canSignUpFor(value)),
    [positionOptions, canSignUpFor]
  );

  // Keep the chosen position one the member can actually be signed up for —
  // a stale selection left over from before eligibility resolved would submit
  // a seat the endpoint refuses.
  useEffect(() => {
    setSignupPosition((current) =>
      signupOptions.some(([value]) => value === current) ? current : (signupOptions[0]?.[0] ?? '')
    );
  }, [signupOptions]);

  // A failed load is not an empty crew: "No crew assigned yet" invited a
  // sign-up on a shift that might be full, and close-out offered no member
  // hours to add.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setLoadFailed(false);
      try {
        const [assignData, checkData, attendanceData, allAttData, detail, handoffData] = await Promise.all([
          schedulingService.getShiftAssignments(shift.id),
          equipmentCheckService.getShiftChecklists(shift.id).then(
            (summaries) => ({ ok: true as const, summaries }),
            () => ({ ok: false as const, summaries: [] as ShiftCheckSummary[] })
          ),
          schedulingService.getMyAttendance(shift.id),
          schedulingService.getShiftAttendance(shift.id).catch(() => null),
          schedulingService.getShift(shift.id).catch(() => null),
          schedulingService.getShiftHandoff(shift.id).catch(() => null),
        ]);
        if (!cancelled) {
          setAssignments(assignData);
          setEquipmentCheckSummaries(checkData.summaries);
          setChecksUnknown(!checkData.ok);
          setMyAttendance(attendanceData);
          setAllAttendance(allAttData ?? []);
          setAttendanceKnown(allAttData !== null);
          // The detail response is the only one carrying the server's own
          // verdicts — `checkin_open`, `signup_closed_reason` — and this panel
          // prefers them over its local re-derivation wherever it has them.
          // Taking only the platoon roster off it left the first render with
          // neither, so the check-in button was offered outside its window
          // until some later action happened to call `refreshAssignments`,
          // which does read the whole record back.
          if (detail) setShift(detail);
          setPlatoonRoster(detail?.platoon_roster ?? []);
          setHandoff(handoffData);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadFailed(true);
          // Shared with the calls section, which a refused shift refuses too.
          toast.error(getErrorMessage(err, 'Failed to load shift details'), { id: shiftLoadToastId(shift.id) });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [shift.id, loadAttempt]);

  // Load members for the assign dropdown and shift officer edit. The member
  // roster comes from the shared store cache (loadMembers is idempotent), so
  // opening the form on multiple shifts doesn't re-download the user list.
  // Only the shift-scoped unavailable set is fetched here.
  useEffect(() => {
    if (!showAssignForm && !showBulkAssign && !isEditing) return;
    void loadMembers();
    if (!showAssignForm && !showBulkAssign) return;
    const loadUnavailable = async () => {
      setPendingFlag('loadingMembers', true);
      try {
        const unavailable = await schedulingService.getUnavailableMembers(shift.id);
        setUnavailableIds(new Set(unavailable));
      } catch {
        // Non-critical — fallback to manual ID entry
      } finally {
        setPendingFlag('loadingMembers', false);
      }
    };
    void loadUnavailable();
    const loadLeaveRequested = async () => {
      try {
        setLeaveRequestedIds(new Set(await schedulingService.getLeaveRequestedMembers(shift.id)));
      } catch {
        // Non-critical — the picker just carries no leave-request note.
        setLeaveRequestedIds(new Set());
      }
    };
    void loadLeaveRequested();
    const loadTrainingSeatOnly = async () => {
      try {
        setTrainingSeatOnlyIds(new Set(await schedulingService.getTrainingSeatOnlyMembers(shift.id)));
      } catch {
        // Non-critical — the server still refuses a crew seat they may not take.
        setTrainingSeatOnlyIds(new Set());
      }
    };
    void loadTrainingSeatOnly();
  }, [showAssignForm, showBulkAssign, isEditing, shift.id, setPendingFlag, loadMembers]);

  // Load apparatus list when editing
  useEffect(() => {
    if (isEditing) void loadShiftApparatus();
  }, [isEditing, loadShiftApparatus]);

  // Load active training programs once, when the assign form is first opened,
  // for the training-slot program dropdown.
  useEffect(() => {
    if (!showAssignForm || trainingPrograms.length > 0) return;
    const loadPrograms = async () => {
      try {
        const programs = await trainingProgramService.getPrograms();
        setTrainingPrograms(
          programs.filter((p) => p.active && !p.is_template).map((p) => ({ id: p.id, name: p.name }))
        );
      } catch {
        // Non-critical — training-slot program link is optional.
      }
    };
    void loadPrograms();
  }, [showAssignForm, trainingPrograms.length]);

  const canFill = useCallback(
    (memberId: string, position: string) =>
      !unavailableIds.has(memberId) &&
      (!trainingSeatOnlyIds.has(memberId) ||
        trainingSeats.some((seat) => seat.seat.toLowerCase() === position.toLowerCase())),
    [unavailableIds, trainingSeatOnlyIds, trainingSeats]
  );

  const filteredMembers = useMemo(() => {
    const available = memberOptions.filter((m) => canFill(m.id, assignForm.position));
    if (!memberSearch) return available;
    const q = memberSearch.toLowerCase();
    return available.filter((m) => m.label.toLowerCase().includes(q));
  }, [memberSearch, memberOptions, canFill, assignForm.position]);

  const refreshAssignments = async () => {
    // `unavailable-members` requires `scheduling.assign`, and only the assign
    // form reads what it returns. Fetching it unconditionally made every
    // *member* self-service action fail loudly after it had already
    // succeeded: confirm, decline, sign up and withdraw all refresh through
    // here, so a plain member saw "Insufficient permissions (LB-PERM-001)"
    // from the read that followed their write — and, on confirm, watched the
    // optimistic status revert to Assigned on a row the server had confirmed.
    //
    // Every caller runs this after its write has succeeded, inside the same
    // try as the write. A failure here must not reach that catch: it would
    // report the write as failed, revert an optimistic status the server has
    // already applied, and skip `onRefresh`. Say what actually happened.
    let results;
    try {
      results = await Promise.all([
        schedulingService.getShiftAssignments(shift.id),
        schedulingService.getShift(shift.id),
        canAssign ? schedulingService.getUnavailableMembers(shift.id) : Promise.resolve(null),
      ]);
    } catch {
      toast.error('Saved, but the crew list could not be refreshed. Close and reopen the shift to see the latest.');
      return;
    }
    const [assignData, shiftData, unavailable] = results;
    setAssignments(assignData);
    // Keep the shift we already have if the refetch comes back empty — a
    // deleted shift, or an error shape the client cannot read. Assigning it
    // blindly put `null` into state and took the whole panel down on the next
    // render, which is a worse answer than briefly stale times.
    if (shiftData) {
      setShift(shiftData);
      setPlatoonRoster(shiftData.platoon_roster ?? []);
    }
    // Left alone rather than cleared when it was not fetched: an empty set
    // means "everybody is available", which is a claim, not an absence.
    if (unavailable) setUnavailableIds(new Set(unavailable));
  };

  // One-click fill-in / hold-over: assign an available platoon member to the
  // shift straight from the roster. Position defaults to firefighter and can
  // be adjusted afterward in the crew board.
  // Surface soft (non-blocking) warnings returned when creating an assignment
  // — EVOC driver eligibility and overtime/hours limits.
  const surfaceAssignmentWarnings = (res: { evoc_warnings?: { message: string }[]; overtime_warnings?: string[] }) => {
    const messages = [...(res.evoc_warnings ?? []).map((w) => w.message), ...(res.overtime_warnings ?? [])];
    if (messages.length > 0) toast(messages.join(' '), { icon: '⚠️' });
  };

  // A driver refused for want of an EVOC certification is a dead end unless we
  // say who can authorize the exception. Keyed off the support code, not the
  // message text, which would break the moment the wording changed.
  /** Whether PrintDocumentButton's dialog is up; see the container's `inert`. */
  const [printDialogOpen, setPrintDialogOpen] = useState(false);

  const [driverBlock, setDriverBlock] = useState<{
    userId: string;
    userName: string;
    reason: string;
  } | null>(null);

  /** Open the blocked dialog for LB-SCHED-001; otherwise toast as usual. */
  const handleAssignmentError = (err: unknown, fallback: string, userId: string, userName: string) => {
    const appError = toAppError(err);
    if (appError.code === DRIVER_NOT_QUALIFIED_CODE) {
      setDriverBlock({ userId, userName, reason: appError.message });
      return;
    }
    toast.error(getErrorMessage(err, fallback));
  };

  const memberName = (userId: string) => memberOptions.find((m) => m.id === userId)?.label ?? 'This member';

  const handleAssignFromRoster = async (userId: string) => {
    setPendingFlag('assigningRoster', true);
    try {
      const res = await schedulingService.createAssignment(shift.id, {
        user_id: userId,
        position: 'firefighter',
      });
      toast.success(`Member assigned to ${noun}`);
      surfaceAssignmentWarnings(res);
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to assign member'));
    } finally {
      setPendingFlag('assigningRoster', false);
    }
  };

  const handleSignup = async (position?: string) => {
    const pos = position || signupPosition;
    setPendingFlag('signingUp', true);
    try {
      const res = await schedulingService.signupForShift(shift.id, { position: pos });
      toast.success(`Signed up for ${noun}`);
      surfaceAssignmentWarnings(res);
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      handleAssignmentError(
        err,
        `Failed to sign up for ${noun}`,
        String(user?.id ?? ''),
        (user && displayNameOf(user)) || 'You'
      );
    } finally {
      setPendingFlag('signingUp', false);
    }
  };

  const handleOpenLateSignup = async (minutes: number) => {
    if (pending.lateSignup) return;
    setPendingFlag('lateSignup', true);
    try {
      await schedulingService.openLateSignup(shift.id, minutes);
      toast.success('Signup reopened — members can claim a seat again');
      // Re-fetch through the panel's own loader, not just `onRefresh`: that
      // callback bumps the *board's* refresh key, while this panel renders its
      // own `shift` state. Without this the toast said signup was reopened and
      // the banner carried on saying it was closed until the dialog was
      // reopened. `getShift` also recomputes the actor-relative
      // `signup_closed_reason`, so the panel reads the server's answer rather
      // than trusting the mutation response (pitfall #11).
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to reopen signup'));
    } finally {
      setPendingFlag('lateSignup', false);
    }
  };

  const handleSetTrainingSeats = async (positions: TrainingSeatRequest[], removeAssignmentId?: string) => {
    try {
      await schedulingService.setTrainingSeats(shift.id, positions, removeAssignmentId);
      toast.success(positions.length > 0 ? 'Training seats updated' : 'Training seats removed');
      // Through the panel's own loader, for the reason given on
      // handleOpenLateSignup: this panel renders its own `shift` state.
      await refreshAssignments();
      // The viewer may be a candidate themselves, and the seat they could
      // take did not exist when their eligibility was last asked.
      refetchEligibility();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to change the training seats'));
    }
  };

  const handleMoveToTrainingSeat = async (assignmentId: string, position: string) => {
    try {
      await schedulingService.moveToTrainingSeat(assignmentId, position);
      toast.success('Moved to the training seat');
      await refreshAssignments();
      refetchEligibility();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to move the member'));
    }
  };

  const handleSetTrainingEvaluator = async (assignmentId: string, evaluatorId: string) => {
    try {
      await schedulingService.updateAssignment(assignmentId, { training_evaluator_id: evaluatorId });
      toast.success('Evaluator updated for the trainee report');
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to change the evaluator'));
    }
  };

  const handleCloseLateSignup = async () => {
    if (pending.lateSignup) return;
    setPendingFlag('lateSignup', true);
    try {
      await schedulingService.closeLateSignup(shift.id);
      toast.success('Late signup closed');
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to close late signup'));
    } finally {
      setPendingFlag('lateSignup', false);
    }
  };

  const handleWithdraw = async () => {
    if (pending.withdrawing) return;
    if (
      !(await confirm({
        title: `Withdraw from ${noun}`,
        message: `Withdraw from this ${noun}? Your seat opens for someone else to claim, and getting it back means signing up again while signup is open.`,
        confirmLabel: 'Withdraw',
        cancelLabel: `Stay on ${noun}`,
      }))
    )
      return;
    setPendingFlag('withdrawing', true);
    try {
      await schedulingService.withdrawSignup(shift.id);
      toast.success(`Withdrawn from ${noun}`);
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, `Failed to withdraw from ${noun}`));
    } finally {
      setPendingFlag('withdrawing', false);
    }
  };

  /**
   * Re-read the shift so its check-in verdict catches up.
   *
   * `checkin_open` is a decision about *now*, taken when the panel loaded, so
   * a refusal is often the window having moved since. Re-reading only the
   * shift — not `refreshAssignments`, whose other two calls are not in
   * question here — lets the button and its reason follow the server.
   */
  const refreshShift = async () => {
    const latest = await schedulingService.getShift(shift.id).catch(() => null);
    if (latest) setShift(latest);
  };

  // The crew board's badges and the Readiness count read the whole crew's
  // attendance, which was loaded once when the panel opened. A check-in, a
  // check-out or a close-out changes it, so each re-reads it: before, the
  // member who had just checked in still read "0 of 2 crew checked in", and a
  // closed-out shift showed no hours against its crew until it was reopened.
  // A failed re-read keeps what is on screen, like the first load's fallback.
  const refreshAttendance = async () => {
    const latest = await schedulingService.getShiftAttendance(shift.id).catch(() => null);
    if (latest) setAllAttendance(latest);
  };

  const handleCheckIn = async () => {
    setCheckingIn(true);
    try {
      const result = await schedulingService.checkIn(shift.id);
      setMyAttendance(result);
      toast.success('Checked in');
      await refreshAttendance();
    } catch (err) {
      // Show what the server said. A bare "Failed to check in" threw away the
      // one sentence that explains an early tap — "This shift has not started
      // yet. Check-in opens 2 hours before the shift starts." — and left the
      // member with nothing to act on. `ShiftCheckInPage` already reports the
      // same refusal this way.
      toast.error(getErrorMessage(err, 'Failed to check in'));
      await refreshShift();
    } finally {
      setCheckingIn(false);
    }
  };

  const handleCheckOut = async () => {
    // A check-out cannot be taken back, so before the scheduled end ask first,
    // as the check-in page does.
    if (
      shift.end_time &&
      new Date(shift.end_time).getTime() > Date.now() &&
      !(await confirm({
        title: 'Check out early?',
        message: `Your ${noun} runs until ${formatTime(shift.end_time, tz)}. Checking out now records your hours up to now, and you cannot check back in to this ${noun}.`,
        confirmLabel: 'Check out now',
        cancelLabel: 'Stay checked in',
        variant: 'warning',
      }))
    ) {
      return;
    }
    setCheckingOut(true);
    try {
      const result = await schedulingService.checkOut(shift.id);
      setMyAttendance(result);
      const hrs = formatHours((result.duration_minutes ?? 0) / 60);
      toast.success(result.check_out_capped ? lateCheckOutMessage(hrs) : `Checked out (${hrs} hrs)`);
      await refreshAttendance();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to check out'));
      await refreshShift();
    } finally {
      setCheckingOut(false);
    }
  };

  const handleConfirm = async (assignmentId: string) => {
    if (pending.confirming) return;
    setPendingFlag('confirming', true);
    const previousStatus = assignments.find((a) => a.id === assignmentId)?.status;
    // Optimistic update — show confirmed immediately
    setAssignments((prev) =>
      prev.map((a) => (a.id === assignmentId ? { ...a, status: AssignmentStatus.CONFIRMED } : a))
    );
    try {
      await schedulingService.confirmAssignment(assignmentId);
      toast.success('Assignment confirmed');
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      // Revert to what the row held before, not a guessed status.
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignmentId && previousStatus ? { ...a, status: previousStatus } : a))
      );
      toast.error(getErrorMessage(err, 'Failed to confirm assignment'));
    } finally {
      setPendingFlag('confirming', false);
    }
  };

  // Declining is only ever offered on your own seat (AssignmentActions renders
  // it under `isCurrentUser`; an officer acting on someone else uses Remove),
  // so it goes through the self-scoped decline endpoint. `updateAssignment`
  // requires scheduling.assign or being the shift's officer and 403s for a
  // plain member answering their own roster.
  const handleDecline = async (assignmentId: string) => {
    if (pending.declining) return;
    setPendingFlag('declining', true);
    const previousStatus = assignments.find((a) => a.id === assignmentId)?.status;
    // Optimistic update — show declined immediately
    setAssignments((prev) =>
      prev.map((a) => (a.id === assignmentId ? { ...a, status: AssignmentStatus.DECLINED } : a))
    );
    try {
      await schedulingService.declineAssignment(assignmentId);
      toast.success('Assignment declined');
      await refreshAssignments();
      // A decline frees the seat, so the board and the tab lists must re-read.
      onRefresh?.();
    } catch (err) {
      // Revert to what the row held before: a confirmed seat that failed to
      // decline is still confirmed, not merely assigned.
      setAssignments((prev) =>
        prev.map((a) => (a.id === assignmentId && previousStatus ? { ...a, status: previousStatus } : a))
      );
      toast.error(getErrorMessage(err, 'Failed to decline assignment'));
    } finally {
      setPendingFlag('declining', false);
    }
  };

  const handleRemove = async (assignmentId: string) => {
    if (pending.removing) return;
    setPendingFlag('removing', true);
    try {
      await schedulingService.deleteAssignment(assignmentId);
      toast.success('Assignment removed');
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove assignment'));
    } finally {
      setPendingFlag('removing', false);
    }
  };

  const handlePositionChange = async (assignmentId: string, newPosition: string, currentPosition: string) => {
    if (newPosition === currentPosition) return;
    setPendingFlag('updatingPosition', true);
    try {
      await schedulingService.updateAssignment(assignmentId, { position: newPosition });
      toast.success('Position updated');
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update position'));
    } finally {
      setPendingFlag('updatingPosition', false);
    }
  };

  const handleSaveAssignmentNotes = async (assignmentId: string) => {
    setPendingFlag('savingNotes', true);
    try {
      await schedulingService.updateAssignment(assignmentId, { notes: blankToNull(editingNotesValue) });
      toast.success('Notes updated');
      setEditingNotesId(null);
      await refreshAssignments();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update notes'));
    } finally {
      setPendingFlag('savingNotes', false);
    }
  };

  const openAssignFormForPosition = (position: string) => {
    setAssignForm({ user_id: '', position, is_training: false, training_program_id: '', training_evaluator_id: '' });
    setMemberSearch('');
    setShowBulkAssign(false);
    setShowAssignForm(true);
    window.setTimeout(() => assignFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };

  const openBulkAssign = () => {
    setBulkDraft({ layout: '', picks: {} });
    setShowAssignForm(false);
    setShowBulkAssign(true);
  };

  const handleBulkAssign = async () => {
    const entries = bulkSelections;
    if (entries.length === 0) {
      toast.error('Select at least one member');
      return;
    }
    setPendingFlag('bulkAssigning', true);
    let successCount = 0;
    for (const [position, userId] of entries) {
      try {
        const res = await schedulingService.createAssignment(shift.id, {
          user_id: userId,
          position,
        });
        successCount++;
        surfaceAssignmentWarnings(res);
      } catch (err) {
        toast.error(`Failed to assign ${positionLabel(position)}: ${getErrorMessage(err, 'Unknown error')}`);
      }
    }
    if (successCount > 0) {
      toast.success(`${successCount} member${successCount > 1 ? 's' : ''} assigned`);
      setShowBulkAssign(false);
      setBulkDraft({ layout: '', picks: {} });
      await refreshAssignments();
      onRefresh?.();
    }
    setPendingFlag('bulkAssigning', false);
  };

  /**
   * Two refusals a scheduling manager may override, each with a required
   * reason; anyone else sees the refusal, as does a manager at a shared
   * station, where the server refuses the override.
   *
   * LB-SCHED-004: the seat is one of the department's own and nothing grants
   * it (owner decision, 2026-11-01). The reason is noted on the assignment
   * and audited.
   * LB-SCHED-005: the member does not meet the seat's medical clearance
   * (owner decisions, 2026-12-14). The reason is audited only: the notes are
   * read by the whole crew.
   *
   * A member can hit both, one after the other, so the overrides already
   * granted are carried into the next attempt, each with its own reason: the
   * seat override's is written on the notes the crew reads, and a clearance
   * reason sent in its place would put the officer's medical note there.
   */
  const [seatOverride, setSeatOverride] = useState<{
    message: string;
    kind: SeatOverrideKind;
    granted: Partial<Record<SeatOverrideKind, string>>;
  } | null>(null);

  const handleAssign = async (reasons: Partial<Record<SeatOverrideKind, string>> = {}) => {
    if (!assignForm.user_id) {
      toast.error('Select a member');
      return;
    }
    setPendingFlag('assigning', true);
    try {
      const res = await schedulingService.createAssignment(shift.id, {
        user_id: assignForm.user_id,
        position: assignForm.position,
        ...(isOutreachSheet ? { outreach_role: assignOutreachRole?.role } : {}),
        ...(canMarkTrainingSlot
          ? {
              is_training: assignForm.is_training,
              training_program_id: assignForm.is_training ? assignForm.training_program_id || undefined : undefined,
              training_evaluator_id: assignForm.is_training ? assignForm.training_evaluator_id || undefined : undefined,
            }
          : {}),
        ...(reasons.seat ? { override_seat_eligibility: true, override_reason: reasons.seat } : {}),
        ...(reasons.clearance
          ? { override_medical_clearance: true, override_medical_clearance_reason: reasons.clearance }
          : {}),
      });
      setSeatOverride(null);
      toast.success('Member assigned');
      surfaceAssignmentWarnings(res);
      setShowAssignForm(false);
      setAssignForm({
        user_id: '',
        position: openPositions[0] ?? positionOptions[0]?.[0] ?? 'firefighter',
        is_training: false,
        training_program_id: '',
        training_evaluator_id: '',
      });
      setMemberSearch('');
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      const appError = toAppError(err);
      const kind: SeatOverrideKind | null =
        appError.code === SEAT_NOT_GRANTED_CODE
          ? 'seat'
          : appError.code === SEAT_REQUIREMENT_NOT_MET_CODE
            ? 'clearance'
            : null;
      if (kind && canManage && !atStation && !reasons[kind]) {
        setSeatOverride({ message: appError.message, kind, granted: reasons });
        return;
      }
      setSeatOverride(null);
      handleAssignmentError(err, 'Failed to assign member', assignForm.user_id, memberName(assignForm.user_id));
    } finally {
      setPendingFlag('assigning', false);
    }
  };

  // Cancel (not delete) the shift — preserves history and notifies crew.
  const handleCancel = async () => {
    setPendingFlag('deleting', true);
    try {
      const updated = await schedulingService.cancelShift(shift.id, cancelReason.trim() || undefined);
      setShift(updated);
      setShowCancelConfirm(false);
      setCancelReason('');
      toast.success(`${Noun} cancelled`);
      await refreshAssignments();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, `Failed to cancel ${noun}`));
    } finally {
      setPendingFlag('deleting', false);
    }
  };

  // The day the edited shift ends: the next one when its end is on or before
  // its start (19:00 to 07:00), later still by the days a 48 or 72 hour tour
  // adds. Worked out in calendar days, so the clocks changing overnight does
  // not move the end by an hour.
  const editFirstEndDate = addCalendarDays(
    editForm.shift_date,
    endsNextDay(editForm.start_time, editForm.end_time) ? 1 : 0
  );
  const editEndDate = addCalendarDays(editFirstEndDate, editForm.extra_days);

  // Edit shift
  const handleSaveEdit = async () => {
    setPendingFlag('saving', true);
    try {
      const trimmedStaffing = editForm.min_staffing.trim();
      // The date and times are sent only when their controls were changed.
      // On a signup sheet the server refuses a time that leaves its event's.
      const whenChanged =
        editForm.shift_date !== shift.shift_date ||
        editForm.start_time !== toTimeValue(shift.start_time) ||
        editForm.end_time !== toTimeValue(shift.end_time) ||
        editForm.extra_days !== extraTourDaysOf(shift.start_time, shift.end_time, tz);
      const payload: Record<string, unknown> = {
        ...(whenChanged ? { shift_date: editForm.shift_date } : {}),
        notes: editForm.notes || null,
        shift_officer_id: editForm.shift_officer_id || null,
        apparatus_id: editForm.apparatus_id || null,
        color: editForm.color || null,
        positions: editForm.positions.length > 0 ? editForm.positions : null,
        min_staffing: trimmedStaffing ? Number(trimmedStaffing) : null,
      };
      if (whenChanged) {
        payload.start_time = localToUTC(`${editForm.shift_date}T${editForm.start_time}`, tz);
        payload.end_time = editForm.end_time ? localToUTC(`${editEndDate}T${editForm.end_time}`, tz) : null;
      }
      const updated = await schedulingService.updateShift(shift.id, payload);
      setShift(updated);
      setIsEditing(false);
      toast.success(`${Noun} updated`);
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, `Failed to update ${noun}`));
    } finally {
      setPendingFlag('saving', false);
    }
  };

  // Delete shift
  const handleDelete = async () => {
    setPendingFlag('deleting', true);
    try {
      await schedulingService.deleteShift(shift.id);
      toast.success(`${Noun} deleted`);
      onClose();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, `Failed to delete ${noun}`));
    } finally {
      setPendingFlag('deleting', false);
    }
  };

  const handleFinalize = async () => {
    if (overrideBlocked) return;
    setPendingFlag('finalizing', true);
    try {
      const entries = Object.entries(manualHours)
        .map(([uid, val]) => ({ user_id: uid, hours: parseFloat(val) }))
        .filter((e) => e.hours > 0 && !isNaN(e.hours));
      const opts: {
        override_incomplete_checks?: boolean;
        override_reason?: string;
        override_missing_reports?: boolean;
        report_override_reason?: string;
        pass_down_notes?: string;
      } = {};
      if (overrideChecks) {
        opts.override_incomplete_checks = true;
        if (overrideReason.trim()) opts.override_reason = overrideReason.trim();
      }
      if (reportGate.override) {
        opts.override_missing_reports = true;
        opts.report_override_reason = reportGate.reason;
      }

      // Notes saved before a reopening are cleared by sending the blank.
      if (passDownNotes.trim() || savedPassDown) opts.pass_down_notes = passDownNotes.trim();
      const updated = await schedulingService.finalizeShift(shift.id, entries.length > 0 ? entries : undefined, opts);
      setShift(updated);
      setManualHours({});
      setPassDownNotes('');
      setOverrideChecks(false);
      setOverrideReason('');
      toast.success(`${Noun} finalized`);
      setShowFinalizeChecklist(false);
      await refreshAttendance();
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, `Failed to finalize ${noun}`));
    } finally {
      setPendingFlag('finalizing', false);
    }
  };

  const handleReopen = async () => {
    setPendingFlag('finalizing', true);
    try {
      const updated = await schedulingService.reopenShift(shift.id, reopenReason.trim() || undefined);
      setShift(updated);
      setShowReopenConfirm(false);
      setReopenReason('');
      toast.success(`${Noun} reopened`);
      onRefresh?.();
    } catch (err) {
      toast.error(getErrorMessage(err, `Failed to reopen ${noun}`));
    } finally {
      setPendingFlag('finalizing', false);
    }
  };

  // Pre-finalization checklist data — only end-of-shift checks gate finalization
  const endOfShiftChecks = useMemo(() => {
    return equipmentCheckSummaries.filter((c) => c.checkTiming === 'end_of_shift');
  }, [equipmentCheckSummaries]);

  const hasIncompleteEquipmentChecks = useMemo(() => {
    return endOfShiftChecks.some((c) => !isShiftCheckCompleted(c));
  }, [endOfShiftChecks]);

  const completedEquipmentChecks = useMemo(() => {
    return endOfShiftChecks.filter(isShiftCheckCompleted);
  }, [endOfShiftChecks]);

  /**
   * Whether the close-out is barred by outstanding end-of-shift checks.
   *
   * The panel tells an officer that overriding records a reason, so an empty box
   * cannot be allowed to pass: `handleFinalize` would drop `override_reason` and
   * the audit event would record `null` — the checks bypassed with none of the
   * accountability the screen promised. That now holds however the box came to
   * be ticked, including when the status is merely unknown, which is why the
   * empty-reason clause stands on `overrideChecks` rather than on the checks
   * being known-incomplete.
   *
   * An unknown status deliberately does *not* block on its own. The server
   * consults these checks only when `require_end_of_shift_checks` is on, and it
   * is the authority either way; refusing to finalize because this panel could
   * not read a status would shut an officer out of a close-out the API would
   * have accepted. The override is offered, not demanded.
   */
  const overrideBlocked =
    (requireEndOfShiftChecks &&
      ((hasIncompleteEquipmentChecks && !overrideChecks) || (overrideChecks && overrideReason.trim().length === 0))) ||
    reportGate.blocked;

  /**
   * What Escape means here, handed to `useDialog` via DialogPanel rather than
   * to a listener of our own.
   *
   * An inline notes editor is cancelled first, so a half-typed note does not
   * take the whole dialog down with it. Routing through the shared stack is
   * also what stops Escape inside a nested dialog (DriverBlockedDialog) from
   * dismissing this panel underneath it — the previous `document` listener had
   * no way to know another dialog was on top.
   */
  const handleDialogEscape = useCallback(() => {
    if (editingNotesId) setEditingNotesId(null);
    else onClose();
  }, [editingNotesId, onClose]);

  const isPast = shift.shift_date < getTodayLocalDate(tz);

  // Whether *this viewer* may still be seated. The server computes it for the
  // caller's own permissions on the detail fetch — including the shift-officer
  // case, which the client cannot resolve — so prefer its answer and fall back
  // to the local actor-aware rule, which covers the org-wide permissions.
  const memberSignupClosed = memberSignupClosedReason(shift, signupWindow);
  const viewerSignupClosed =
    shift.signup_closed_reason ?? signupClosedReason(shift, signupWindow, { canAssign, canManage });
  // Officers keep their own controls until *their* deadline, not the member's:
  // the grace period exists precisely so an officer can seat somebody after
  // the crew has gone out. Past it, `create_assignment` refuses them too, so
  // leaving the form enabled only makes them fill it in to earn an error.
  const canAssignNow = canAssign && !shift.is_finalized && viewerSignupClosed === null;
  // The capped value, not the stored one: a reopening written before the
  // roster deadline existed can outlive it, and the server honours it only up
  // to that point. Showing the raw timestamp promised officers that members
  // could claim until tomorrow on a shift the API had already closed.
  // Whether the shift is over, by the server's rule rather than the calendar's.
  // `finalize_shift` accepts anything whose end has passed; `isPast` is
  // day-granular, so a shift that ended at 06:00 this morning could not be
  // closed out until tomorrow — and the close-out queue, which uses this same
  // instant, lists it today. A queue row whose destination offers no button is
  // a dead end.
  const hasEnded = (() => {
    const end = shiftEndInstant(shift, signupWindow);
    return end !== null && end <= Date.now();
  })();
  const lateSignupUntil = effectiveLateSignupUntil(shift, signupWindow);
  const lateSignupOpen = lateSignupUntil !== null && lateSignupUntil > Date.now();
  // Past the shift's end plus the grace period the roster is a record, and its
  // live controls stop applying — see `rosterLocked`. Deliberately not
  // `isPast`: that is day-granular and true from midnight, which would take an
  // overnight crew's controls away mid-shift.
  //
  // Never locked on a grace period that has not been fetched. `useSignupWindow`
  // returns the built-in 60 minutes until the department's settings land, and
  // that default is chosen to be permissive for a *claim* button — for a lock
  // it is the opposite, so a department running a four-hour grace would watch
  // its controls vanish on a shift the server still accepts, and a failed
  // settings fetch would leave them gone for the life of the panel. Unknown
  // means unlocked unless the shift is already finalized.
  const isRosterLocked =
    shift.is_finalized || (settingsLoaded && rosterLocked(shift, signupWindow, { canAssign, canManage }));

  /**
   * Has the shift begun? Nobody can be present for a shift eight days out, so
   * "0/2 present" on one read as an alarm rather than as a fact not yet
   * knowable. Attendance is shown once this is true — or as soon as anybody has
   * actually checked in, because the check-in window opens before the shift
   * does (two hours by default, up to 24 via `checkin_opens_hours_before`), and
   * a real arrival must never be hidden.
   */
  const hasStarted = useMemo(() => {
    const today = getTodayLocalDate(tz);
    if (shift.shift_date < today) return true;
    if (shift.shift_date > today) return false;
    if (!shift.start_time) return true;
    if (shift.start_time.includes('T')) {
      const start = new Date(shift.start_time);
      return isNaN(start.getTime()) || start.getTime() <= Date.now();
    }
    // A bare "HH:MM" is a wall-clock time on the shift's own date, so compare
    // it against the clock in the department's timezone, not the browser's.
    return shift.start_time <= toTimeValue(new Date().toISOString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shift.shift_date, shift.start_time, tz]);

  // Only active (assigned/confirmed) assignments fill crew board slots and
  // count toward staffing.  Declined, cancelled, and no-show members should
  // leave the slot open so it can be filled by someone else.
  const activeStatuses = new Set<string>([AssignmentStatus.ASSIGNED, AssignmentStatus.CONFIRMED]);
  const activeAssignments = useMemo(
    () => assignments.filter((a) => activeStatuses.has(a.status || 'assigned')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assignments]
  );
  const inactiveAssignments = useMemo(
    () => assignments.filter((a) => !activeStatuses.has(a.status || 'assigned')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assignments]
  );

  const isUserAssigned = activeAssignments.some((a) => a.user_id === user?.id);

  // Members in a training seat are listed with the training seats, not with
  // the crew: among the crew they read as the seat they are learning being
  // covered. The seat's token comes from the shift, never composed here.
  const traineeAssignments = useMemo(
    () =>
      activeAssignments.filter((a) =>
        trainingSeats.some((seat) => seat.seat.toLowerCase() === a.position.toLowerCase())
      ),
    [activeAssignments, trainingSeats]
  );
  const crewAssignments = useMemo(
    () => activeAssignments.filter((a) => !traineeAssignments.includes(a)),
    [activeAssignments, traineeAssignments]
  );

  // A trainee cleared for the crew seat they ride in is crew. The server's
  // answer, read off the shift's roster.
  const crewSeatsHeld = useMemo(() => {
    const filling = new Map(
      (shift.roster ?? [])
        .filter((seat) => seat.crew_seat && seat.counts_as_crew)
        .map((seat) => [seat.assignment_id, seat.crew_seat ?? ''])
    );
    return [
      ...crewAssignments.map((a) => a.position),
      ...traineeAssignments.flatMap((a) => (filling.has(a.id) ? [filling.get(a.id) ?? ''] : [])),
    ];
  }, [crewAssignments, traineeAssignments, shift.roster]);
  const crewStrength = crewSeatsHeld.length;

  const attendanceByUser = useMemo(() => {
    const map = new Map<string, (typeof allAttendance)[0]>();
    for (const att of allAttendance) {
      map.set(att.user_id, att);
    }
    return map;
  }, [allAttendance]);

  // Build crew board data: for each apparatus position, find the assignment(s) filling it
  const crewBoard = useMemo(() => {
    if (!hasApparatusPositions) return null;
    const usedIds = new Set<string>();
    // On an outreach sheet an open seat is shown as one of the roles still
    // needed. Which open seat gets which role is arbitrary; the counts are the
    // server's own, so the board shows exactly what is left to fill.
    // Required seats first, so the ones marked optional are the spare ones.
    const stillNeeded = outreachRoles
      .flatMap((role) =>
        Array.from({ length: role.remaining }, (_, i) => ({ label: role.label, required: i < stillRequired(role) }))
      )
      .sort((a, b) => Number(b.required) - Number(a.required));
    return seatLayout(apparatusPositions, trainingSeats).map((slot) => {
      const posName = slot.position;
      const filled = activeAssignments.find(
        (a) => a.position.toLowerCase() === posName.toLowerCase() && !usedIds.has(a.id)
      );
      if (filled) usedIds.add(filled.id);
      const openRole = filled ? undefined : stillNeeded.shift();
      const outreachRoleLabel = filled ? (filled.outreach_role_label ?? null) : (openRole?.label ?? null);
      return {
        position: posName,
        required: openRole?.required ?? slot.required,
        label: shiftSeatLabel(slot),
        isTraining: slot.isTraining,
        assignment: filled || null,
        outreachRoleLabel,
      };
    });
  }, [hasApparatusPositions, apparatusPositions, trainingSeats, activeAssignments, outreachRoles]);

  // Crew with no row on the board. Read off the board itself, so nobody is
  // missing from both: a trainee may be using the seat a member was put in.
  const extraAssignments = useMemo(() => {
    const onBoard = new Set((crewBoard ?? []).map((row) => row.assignment?.id));
    return crewAssignments.filter((a) => !onBoard.has(a.id));
  }, [crewBoard, crewAssignments]);

  // Short means what the staffing report means by it: a required crew seat
  // stands empty, or is used by a trainee who does not count as crew. An
  // optional seat nobody took is not a shortage, nor is an empty training
  // seat. Where no seat is named, or none is required, the headcount decides.
  const isShortHanded = useMemo(() => {
    // A signup sheet's seats are all plain volunteer seats, so how many of
    // each role the event requires is what says whether it is short.
    if (isOutreachSheet) return outreachRoles.some((role) => stillRequired(role) > 0);
    const required = hasApparatusPositions
      ? apparatusPositions.filter((slot) => slot.required).map((slot) => slot.position.toLowerCase())
      : [];
    if (required.length === 0) return crewStrength < (shift.min_staffing ?? (hasApparatusPositions ? 1 : 0));
    const held = crewSeatsHeld.map((position) => position.toLowerCase());
    const count = (names: string[], name: string) => names.filter((n) => n === name).length;
    return required.some((name) => count(held, name) < count(required, name));
  }, [
    hasApparatusPositions,
    apparatusPositions,
    crewSeatsHeld,
    crewStrength,
    shift.min_staffing,
    isOutreachSheet,
    outreachRoles,
  ]);

  const openPositions = useMemo(
    // A training seat is only for a member in its program, so it is not one of
    // the seats an officer is filling the crew with.
    () => crewBoard?.filter((s) => !s.assignment && !s.isTraining).map((s) => s.position) || [],
    [crewBoard]
  );
  const crewLayout = (crewBoard ?? []).map((s) => s.position).join('|');
  const bulkAssignments = bulkDraft.layout === crewLayout ? bulkDraft.picks : {};
  const setBulkPick = (seat: number, userId: string) =>
    setBulkDraft((prev) => ({
      layout: crewLayout,
      picks: { ...(prev.layout === crewLayout ? prev.picks : {}), [seat]: userId },
    }));
  const openSeats = useMemo(
    () => crewBoard?.flatMap((s, seat) => (s.assignment || s.isTraining ? [] : [{ seat, position: s.position }])) ?? [],
    [crewBoard]
  );
  // Only choices on seats still open count; one whose seat was filled in the
  // meantime is neither shown nor sent.
  const bulkSelections = openSeats.flatMap(({ seat, position }) => {
    const userId = bulkAssignments[seat];
    return userId ? [[position, userId] as const] : [];
  });

  // Seats are open but none of them are theirs to take. Say so once, under the
  // board — a board of open seats with every button quietly missing reads as a
  // broken page, which is the confusion this gating exists to end.
  const showNoClaimableSeatNote =
    !isPast &&
    !isUserAssigned &&
    !isOutreachSheet &&
    !eligibilityLoading &&
    eligibilityError === null &&
    !viewerSignupClosed &&
    openPositions.length > 0 &&
    !(crewBoard ?? []).some((s) => !s.assignment && canSignUpFor(s.position));

  // Default the assign form to the first open position
  useEffect(() => {
    if (positionOptions.length > 0 && !assignForm.position) {
      const firstOpen = openPositions[0];
      const fallback = positionOptions[0];
      const defaultPos = firstOpen ?? fallback?.[0];
      if (defaultPos) setAssignForm((f) => ({ ...f, position: defaultPos }));
    }
  }, [positionOptions, assignForm.position, openPositions]);

  const inputCls = 'form-input px-3 text-sm focus:ring-violet-500';

  const renderAssignmentRow = (assignment: Assignment) => {
    const isCurrentUser = assignment.user_id === user?.id;
    const isEditingNotes = !shift.is_finalized && editingNotesId === assignment.id;
    return (
      <div
        key={assignment.id}
        data-testid="crew-roster-row"
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 sm:p-3 ${isCurrentUser ? 'border-violet-500/30 bg-violet-500/5' : 'border-theme-surface-border bg-theme-surface-hover/30'}`}
      >
        {/* Under 640px the member takes the whole first line and the actions
            wrap beneath it: beside the status badge, Remove and notes, a
            390px row left the name "Lt. …". */}
        <div className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-0 sm:gap-3">
          <div className="bg-theme-surface-hover text-theme-text-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-medium">
            {(assignment.user_name || '?').charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-theme-text-primary text-sm font-medium wrap-break-word">
              {assignment.user_name || 'Unknown'}{' '}
              {isCurrentUser && <span className="text-xs text-violet-500">(You)</span>}
            </p>
            <PositionEditor
              assignmentId={assignment.id}
              currentPosition={assignment.position}
              {...(assignment.outreach_role_label ? { displayLabel: assignment.outreach_role_label } : {})}
              positionOptions={positionOptions}
              onSave={(id, newPos, curPos) => {
                void handlePositionChange(id, newPos, curPos);
              }}
              editable={canAssign && (settingsLoaded || !isPast) && !isRosterLocked && !assignment.outreach_role_label}
              updatingPosition={pending.updatingPosition}
            />
            <SeatClearanceBadge state={clearanceOf(assignment.id)} />
            {assignment.on_leave && (
              // A seat held from before the leave was edited, or an outreach
              // sheet, which leave does not stop.
              <span className="mt-0.5 mr-1 inline-block rounded-full border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                On leave
              </span>
            )}
            {assignment.is_training && (
              <span
                className="mt-0.5 ml-1.5 inline-block rounded-full border border-sky-500/20 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300"
                title={
                  assignment.training_program_name
                    ? `Training slot — ${assignment.training_program_name}`
                    : 'Training slot'
                }
              >
                Training
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1 sm:gap-2">
          <AssignmentActions
            assignmentId={assignment.id}
            effectiveStatus={assignment.status || 'assigned'}
            isCurrentUser={isCurrentUser || false}
            canAssign={canAssign}
            locked={isRosterLocked}
            onConfirm={(id) => {
              void handleConfirm(id);
            }}
            onDecline={(id) => {
              void handleDecline(id);
            }}
            onRemove={(id) => {
              void handleRemove(id);
            }}
            pendingConfirming={pending.confirming}
            pendingDeclining={pending.declining}
            pendingRemoving={pending.removing}
          />
          {canAssign && !isPast && !shift.is_finalized && !isEditingNotes && (
            <button
              onClick={() => {
                setEditingNotesId(assignment.id);
                setEditingNotesValue(assignment.notes || '');
              }}
              className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-sm p-1.5 transition-colors ${assignment.notes ? 'text-violet-500 hover:bg-violet-500/10' : 'text-theme-text-muted hover:bg-violet-500/10 hover:text-violet-500'}`}
              aria-label="Edit notes"
              title={assignment.notes ? 'Edit notes' : 'Add notes'}
            >
              <FileText className="h-4 w-4" />
            </button>
          )}
        </div>
        {/* Assignment notes display */}
        {assignment.notes && !isEditingNotes && (
          <p className="text-theme-text-muted basis-full pl-11 text-xs">{assignment.notes}</p>
        )}
        {/* Inline notes editor */}
        {isEditingNotes && (
          <div className="flex basis-full items-center gap-2 pl-11">
            <input
              type="text"
              value={editingNotesValue}
              onChange={(e) => setEditingNotesValue(e.target.value)}
              placeholder="Assignment notes…"
              className="form-input-sm flex-1 text-xs"
              autoFocus
              aria-label="Assignment notes"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSaveAssignmentNotes(assignment.id);
                else if (e.key === 'Escape') setEditingNotesId(null);
              }}
            />
            <button
              onClick={() => {
                void handleSaveAssignmentNotes(assignment.id);
              }}
              disabled={pending.savingNotes}
              className="rounded-sm bg-violet-700 px-2 py-1 text-xs text-white hover:bg-violet-800 disabled:opacity-50"
            >
              {pending.savingNotes ? 'Saving…' : 'Save'}
            </button>
            <button
              onClick={() => setEditingNotesId(null)}
              className="text-theme-text-muted hover:text-theme-text-primary px-2 py-1 text-xs"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    );
  };

  /**
   * Bound once and rendered in one of two places, never both: a second copy
   * would put a second "Close panel" control in the accessibility tree.
   */
  const closeButton = (
    <button
      ref={closeRef}
      onClick={onClose}
      onFocus={() => {
        closeHadFocus.current = true;
      }}
      onBlur={() => {
        closeHadFocus.current = false;
      }}
      className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg p-2 transition-colors"
      aria-label="Close panel"
    >
      <X className="h-5 w-5" />
    </button>
  );

  return (
    <>
      {/* Portalled to the body: a `fixed` shell is only positioned against the
          viewport while no ancestor establishes a containing block, and the
          app's `card` utility carries backdrop-blur, which does. */}
      <DialogPortal>
        {/* `inert` while a dialog this panel opened sits on top of it.

            Both of them — the driver-qualification dialog and the
            receipt-printer dialog behind "Print roster" — render through
            <Modal>, which portals to the body, so each is a DOM *sibling* of
            this container rather than a descendant. Two sibling surfaces both
            asserting aria-modal each claim everything outside themselves is
            inert, and assistive technology is left to guess which is live.

            Named flags rather than the depth of the shared dialog stack: depth
            cannot tell a dialog stacked above this one from a dialog that was
            already open beneath it when this panel mounted. That happens here —
            SchedulingPage's Create Shift dialog registers on the same page, and
            a `?shift=` deep link can resolve while it is open — and keying on
            depth made the panel on top inert, so it painted but took no input.

            `inert` drops this subtree from the accessibility tree and from
            focus; the outer focus trap goes quiet on its own, since nothing it
            can reach stays focusable. */}
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shift-detail-title"
          inert={driverBlock !== null || printDialogOpen}
        >
          {/* Scrim as an empty sibling of the panel, so it carries no z-index
              of its own (see the modal-overlay utility) and no pointer events. */}
          <div className="modal-overlay pointer-events-none" aria-hidden="true" />

          {/* DialogPanel supplies `modal-panel` plus the shared focus trap,
              body scroll lock, stack-aware Escape and overlay registration.
              modal-panel-scroll is the height cap this panel scrolls within —
              without it a taller-than-viewport panel centred by `items-center`
              puts its title above the screen with nothing to scroll. */}
          <DialogPanel
            onClose={handleDialogEscape}
            className="modal-panel-scroll relative z-10 w-full max-w-[calc(100vw-2rem)] overscroll-contain sm:max-w-4xl"
          >
            {/* Header */}
            <div className="modal-header-sticky p-4 sm:p-6">
              <div className="flex flex-wrap items-start gap-x-2 gap-y-3 sm:items-center">
                <div className="min-w-0 flex-1">
                  <h2 id="shift-detail-title" className="text-theme-text-primary text-lg font-bold sm:text-xl">
                    {outreachTitle(shift) ?? 'Shift Details'}
                  </h2>
                  <p className="text-theme-text-secondary mt-1 truncate text-xs sm:text-sm">
                    {formatCalendarDate(shift.shift_date, {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </p>
                  {outreachTitle(shift) && <OutreachTag className="mt-1.5" />}
                  {platoonsEnabled && shift.platoon && (
                    <span className="mt-1.5 inline-block rounded-full border border-violet-500/20 bg-violet-500/10 px-2 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300">
                      Platoon {shift.platoon}
                    </span>
                  )}
                  {shift.duty_type === ShiftDutyType.ON_CALL && (
                    <span className="mt-1.5 ml-1 inline-block rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-0.5 text-xs font-medium text-sky-800 dark:text-sky-300">
                      On call (recall)
                    </span>
                  )}
                </div>
                {/* Close sits on the title's line at every width; the other
                    actions drop to a row of their own below 640px.

                    The dialog is inset 1rem, so a 390px phone leaves 343px of
                    header — and on a future shift a manager sees four labelled
                    actions here (Close out shift needs `isPast`, so it never
                    joins Edit/Delete/Cancel). Sharing one line with them
                    squeezed the title until "Shift Details" wrapped mid-phrase.
                    Giving the actions their own row costs ~40px of sticky
                    header and keeps every label readable, which the
                    `action-bar` utility's sr-only trick would not: two of these
                    actions are destructive, and a phone has no hover to recover
                    a title attribute from a bare glyph.

                    The close button is placed by `isWideHeader` rather than by
                    CSS `order`, because reordering moves the button visually
                    and leaves it where it was in the tab sequence. Below 640px
                    it reads above the action row and must be focused before it;
                    above, it reads after and must be focused last. */}
                {!isWideHeader && closeButton}
                <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto sm:justify-end">
                  {canManage && !isPast && !shift.is_finalized && !isCancelled && (
                    <>
                      <button
                        onClick={() => {
                          setEditForm({
                            shift_date: shift.shift_date,
                            start_time: toTimeValue(shift.start_time),
                            end_time: toTimeValue(shift.end_time),
                            extra_days: extraTourDaysOf(shift.start_time, shift.end_time, tz),
                            apparatus_id: shift.apparatus_id || '',
                            color: shift.color || '',
                            notes: shift.notes || '',
                            shift_officer_id: shift.shift_officer_id || '',
                            positions: shift.positions ?? [],
                            min_staffing: shift.min_staffing != null ? String(shift.min_staffing) : '',
                          });
                          setIsEditing(!isEditing);
                        }}
                        className="text-theme-text-muted mobile-touch-target gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors hover:bg-violet-500/10 hover:text-violet-500"
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                        Edit
                      </button>
                    </>
                  )}
                  {/* Narrower than Edit on purpose: `delete_shift` refuses a
                      shift that has started, because deleting cascades to its
                      attendance and calls. `hasStarted` is that same instant;
                      `isPast` would keep Delete on a crew already checked in. */}
                  {canManage && !atStation && !hasStarted && !shift.is_finalized && !isCancelled && (
                    <button
                      onClick={() => setShowDeleteConfirm(true)}
                      className="text-theme-text-muted mobile-touch-target gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors hover:bg-red-500/10 hover:text-red-500"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      Delete
                    </button>
                  )}
                  {/* Outside the manage block on purpose: the endpoint authorizes
                  scheduling.view as well as scheduling.manage, so gating the
                  control on manage would deny it to the crew the roster is
                  for — including the shift officer without a department-wide
                  grant. Not tied to the shift's lifecycle either: a finished
                  shift's roster is still worth printing for the record. The
                  button hides itself when no receipt printer is registered. */}
                  <PrintDocumentButton
                    document={StationDocument.SHIFT_ROSTER}
                    recordId={shift.id}
                    label="Print roster"
                    onOpenChange={setPrintDialogOpen}
                  />
                  {canManageShift && !atStation && !isPast && !shift.is_finalized && !isCancelled && (
                    <button
                      onClick={() => setShowCancelConfirm(true)}
                      className="text-theme-text-muted mobile-touch-target gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors hover:bg-amber-500/10 hover:text-amber-500"
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      Cancel {noun}
                    </button>
                  )}
                  {/* Hidden while the checklist is open: this button and the one at
                  the foot of that panel both finalise the shift, and showing
                  both at once read as two different commitments. */}
                  {canManageShift &&
                    (isPast || hasEnded) &&
                    !loadFailed &&
                    !shift.is_finalized &&
                    !isCancelled &&
                    !showFinalizeChecklist && (
                      <button
                        onClick={() => setShowFinalizeChecklist(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-green-800"
                        aria-label={`Close out ${noun}`}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Close out {noun}
                      </button>
                    )}
                </div>
                {isWideHeader && closeButton}
              </div>
            </div>

            <div className="space-y-5 p-4 sm:space-y-6 sm:p-6">
              {/* Handoff from the previous crew on this apparatus */}
              {/* The date arrived raw ("2026-08-01") two lines under "Wednesday,
              August 12, 2026", eleven days stale, with nothing marking it as
              old — so a note left by a crew a week and a half ago read as
              yesterday's. Written out, and told how long ago it was.
              Measured against the shift on screen rather than against today:
              the endpoint returns the last shift before *this* one, so an
              archived shift would otherwise call its own handoff months old. */}
              {handoff?.pass_down_notes &&
                (() => {
                  const age = calendarDaysBetween(handoff.shift_date, shift.shift_date);
                  const ageWords =
                    age === null || age >= 0 ? null : age === -1 ? 'yesterday' : `${Math.abs(age)} days ago`;
                  return (
                    <div className="rounded-lg border border-sky-500/20 bg-sky-500/10 px-3 py-2">
                      <p className="mb-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                        Handoff from the previous shift
                        {handoff.shift_date
                          ? ` — ${formatCalendarDate(handoff.shift_date, { weekday: 'short', month: 'short', day: 'numeric' })}`
                          : ''}
                        {ageWords ? ` (${ageWords})` : ''}
                      </p>
                      {age !== null && age <= -3 && (
                        <p className="mb-1 text-[11px] text-sky-700/80 dark:text-sky-300/80">
                          This is the most recent pass-down on this apparatus, not a note from the last crew on duty.
                        </p>
                      )}
                      <p className="text-theme-text-primary text-sm whitespace-pre-wrap">{handoff.pass_down_notes}</p>
                    </div>
                  );
                })()}

              {/* Readiness — present vs assigned, staffing, outstanding start checks */}
              {!shift.is_finalized &&
                !isCancelled &&
                !(!isPast && shift.shift_date > getTodayLocalDate(tz)) &&
                activeAssignments.length > 0 &&
                (() => {
                  const checkedInIds = new Set(allAttendance.filter((a) => a.checked_in_at).map((a) => a.user_id));
                  const presentCount = activeAssignments.filter((a) => checkedInIds.has(a.user_id)).length;
                  const target = hasApparatusPositions ? apparatusPositions.length : (shift.min_staffing ?? 0);
                  const understaffed = target > 0 && isShortHanded;
                  const outstandingStartChecks = equipmentCheckSummaries.filter(
                    (c) => c.checkTiming === 'start_of_shift' && !isShiftCheckCompleted(c)
                  ).length;
                  return (
                    <div className="card flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-xs">
                      <span className="text-theme-text-secondary font-semibold">Readiness</span>
                      {/* Two counts with different denominators — "0/2 present" beside
                      "2/3 staffed" — read as though the screen contradicted
                      itself. Each names its own subject now, in the wording the
                      close-out checklist already uses. */}
                      {attendanceKnown && (hasStarted || presentCount > 0) && (
                        <span className="text-theme-text-primary">
                          {presentCount} of {activeAssignments.length} crew checked in
                        </span>
                      )}
                      {target > 0 && (
                        <span
                          className={
                            understaffed ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-theme-text-muted'
                          }
                        >
                          {crewStrength} of {target} positions filled
                          {understaffed ? ' — running short' : ''}
                        </span>
                      )}
                      {outstandingStartChecks > 0 && (
                        <span className="text-amber-700 dark:text-amber-400">
                          {outstandingStartChecks} start-of-shift check{outstandingStartChecks > 1 ? 's' : ''} pending
                        </span>
                      )}
                    </div>
                  );
                })()}

              {/* Delete Confirmation */}
              {showDeleteConfirm && (
                <div className="space-y-3 rounded-lg border border-red-500/20 bg-red-500/10 p-4">
                  <p className="text-sm text-red-700 dark:text-red-300">
                    Delete this {noun}? Its assignments, attendance records, logged calls and swap requests are removed
                    with it, and this cannot be undone.
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => setShowDeleteConfirm(false)}
                      className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        void handleDelete();
                      }}
                      disabled={pending.deleting}
                      className="btn-primary flex items-center gap-1 px-3 py-1.5 text-sm"
                    >
                      {pending.deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                      Delete {Noun}
                    </button>
                  </div>
                </div>
              )}

              {/* Cancel Confirmation */}
              {showCancelConfirm && (
                <div className="space-y-3 rounded-lg border border-amber-500/20 bg-amber-500/10 p-4">
                  <p className="text-sm text-amber-700 dark:text-amber-300">
                    Cancel this {noun}? The record is kept, all assignments are marked cancelled, and the assigned crew
                    is notified.
                  </p>
                  <div>
                    <label htmlFor="cancel-reason" className="text-theme-text-secondary mb-1 block text-xs font-medium">
                      Reason (optional)
                    </label>
                    <input
                      id="cancel-reason"
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="e.g. station closed for weather"
                      className={inputCls}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => {
                        setShowCancelConfirm(false);
                        setCancelReason('');
                      }}
                      className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                    >
                      Keep {Noun}
                    </button>
                    <button
                      onClick={() => {
                        void handleCancel();
                      }}
                      disabled={pending.deleting}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                    >
                      {pending.deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                      Cancel {Noun}
                    </button>
                  </div>
                </div>
              )}

              {/* Cancelled banner */}
              {isCancelled && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-600" />
                  <div className="text-sm">
                    <span className="font-medium text-amber-700 dark:text-amber-300">This {noun} is cancelled.</span>
                    {shift.cancellation_reason && (
                      <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">{shift.cancellation_reason}</p>
                    )}
                  </div>
                </div>
              )}

              {/* Pre-shift work logged against this shift. Here rather than only
              in the close-out so an officer can review it on any department's
              close-out, and after finalizing. Hidden while the wizard is open,
              which shows the same list on its attendance step. */}
              {canManageShift && !(showFinalizeChecklist && callTrackingMode === 'count_only') && (
                <ShiftPreShiftWorkSection shiftId={shift.id} />
              )}

              {/* Close-out. A department that records call counts rather than
              incidents gets the three-step wizard, which saves each step as it
              goes; everyone else keeps the single checklist below unchanged. */}
              {showFinalizeChecklist && callTrackingMode === 'count_only' && (
                <ShiftCloseoutWizard
                  shiftId={shift.id}
                  unitLabel={shift.apparatus_unit_number || shift.apparatus_name || 'this apparatus'}
                  tz={tz}
                  outstandingChecks={endOfShiftChecks.filter((c) => !isShiftCheckCompleted(c)).length}
                  requireChecks={requireEndOfShiftChecks}
                  shiftStart={shift.start_time}
                  shiftEnd={shift.end_time}
                  onCancel={() => setShowFinalizeChecklist(false)}
                  onFinalized={() => {
                    setShowFinalizeChecklist(false);
                    void refreshAttendance();
                    // Mirrors handleFinalize: refresh the panel's own copy of the
                    // shift and let the parent list re-read it too. The close-out
                    // is saved either way; a failed re-read says so rather than
                    // leaving the shift drawn as open (SCH2-69).
                    void schedulingService
                      .getShift(shift.id)
                      .then((updated) => {
                        if (updated) setShift(updated);
                      })
                      .catch(() => {
                        toast.error(
                          `${Noun} closed out, but it could not be refreshed. Close and reopen it to see the latest.`
                        );
                      });
                    onRefresh?.();
                  }}
                />
              )}

              {/* Finalize Checklist */}
              {showFinalizeChecklist && callTrackingMode !== 'count_only' && (
                <div className="space-y-3 rounded-lg border border-green-500/20 bg-green-500/5 p-4">
                  <h3 className="text-theme-text-primary flex items-center gap-2 text-sm font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-green-600" /> Before you close this {noun}
                  </h3>

                  {/* Green and amber were equally passable, so an officer had no way
                  to tell a row that stops the close-out from one that is merely
                  recorded against the shift — which trains people to ignore
                  both. Two headed groups instead, and the pending-checks row
                  only claims to block when enforcement is actually on. */}
                  {hasIncompleteEquipmentChecks && requireEndOfShiftChecks && (
                    <div className="space-y-2 text-sm">
                      <p className="text-[11px] font-semibold tracking-wide text-red-700 uppercase dark:text-red-400">
                        Must be resolved first
                      </p>
                      <div className="flex items-start gap-2 rounded-md border border-red-500/20 bg-red-500/10 p-2">
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
                        <div>
                          <span className="font-medium text-red-700 dark:text-red-400">
                            Must fix before close-out: end-of-shift equipment checks incomplete
                          </span>
                          <p className="mt-0.5 text-xs text-red-600 dark:text-red-300">
                            {endOfShiftChecks.filter((c) => !isShiftCheckCompleted(c)).length} end-of-shift checklist
                            {endOfShiftChecks.filter((c) => !isShiftCheckCompleted(c)).length !== 1 ? 's' : ''} still
                            pending. Complete them, or override below with a reason that goes on the record.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2 text-sm">
                    <p className="text-theme-text-muted text-[11px] font-semibold tracking-wide uppercase">
                      Noted on the record
                    </p>
                    {checksUnknown ? (
                      <div className="flex items-start gap-2 rounded-md border border-amber-500/20 bg-amber-500/10 p-2">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-600"
                          aria-hidden="true"
                        />
                        <div>
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            Equipment check status could not be read
                          </span>
                          <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
                            Reading them needs an Inventory checklist permission your account may not have, so
                            outstanding checks are not counted below.
                            {requireEndOfShiftChecks
                              ? ' Your department blocks close-out on them, so the server may still refuse this.'
                              : ' Your department does not block close-out on them.'}
                          </p>
                        </div>
                      </div>
                    ) : hasIncompleteEquipmentChecks && !requireEndOfShiftChecks ? (
                      <div className="flex items-start gap-2 rounded-md border border-amber-500/20 bg-amber-500/10 p-2">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-600"
                          aria-hidden="true"
                        />
                        <div>
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            End-of-shift equipment checks incomplete
                          </span>
                          <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
                            {endOfShiftChecks.filter((c) => !isShiftCheckCompleted(c)).length} end-of-shift checklist
                            {endOfShiftChecks.filter((c) => !isShiftCheckCompleted(c)).length !== 1 ? 's' : ''} still
                            pending. The shift will close with them outstanding.
                          </p>
                        </div>
                      </div>
                    ) : endOfShiftChecks.length > 0 && !hasIncompleteEquipmentChecks ? (
                      <div className="flex items-center gap-2 rounded-md border border-green-500/20 bg-green-500/10 p-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-green-700 dark:text-green-600" />
                        <span className="text-green-700 dark:text-green-400">
                          {completedEquipmentChecks.length} equipment check
                          {completedEquipmentChecks.length === 1 ? '' : 's'} completed
                        </span>
                      </div>
                    ) : endOfShiftChecks.length === 0 ? (
                      // Said rather than omitted: with no row at all the section
                      // looked complete, and an officer could not tell "nothing
                      // to check" from "checks not reported".
                      <div className="border-theme-surface-border bg-theme-surface flex items-center gap-2 rounded-md border p-2">
                        <Info className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="text-theme-text-secondary">
                          No end-of-shift equipment checklist applies to this shift
                        </span>
                      </div>
                    ) : // Outstanding checks under enforcement are reported once, in
                    // "Must be resolved first" above; falling through to the
                    // line above here told the officer no checklist applied.
                    null}

                    {/* Attendance check-in/out summary */}
                    {(() => {
                      const checkedIn = allAttendance.filter((a) => a.checked_in_at);
                      const checkedOut = allAttendance.filter((a) => a.checked_out_at);
                      const totalAssigned = activeAssignments.length;
                      const allOut = checkedOut.length >= totalAssigned && totalAssigned > 0;
                      return (
                        <div
                          className={`flex items-start gap-2 rounded-md border p-2 ${
                            allOut
                              ? 'border-green-500/20 bg-green-500/10'
                              : checkedIn.length > 0
                                ? 'border-amber-500/20 bg-amber-500/10'
                                : 'bg-theme-surface border-theme-surface-border'
                          }`}
                        >
                          <Users
                            className={`mt-0.5 h-4 w-4 shrink-0 ${allOut ? 'text-green-700 dark:text-green-600' : checkedIn.length > 0 ? 'text-amber-700 dark:text-amber-600' : 'text-theme-text-muted'}`}
                          />
                          <div>
                            {/* "N of M" only reads as sense while N <= M. Somebody
                            can check in to a shift they were never assigned to —
                            covering at short notice, which is normal — and the
                            officer then read "4 of 3 checked in". */}
                            <span className="text-theme-text-secondary text-sm">
                              {checkedIn.length > totalAssigned
                                ? `${checkedIn.length} checked in (${totalAssigned} assigned)`
                                : `${checkedIn.length} of ${totalAssigned} checked in`}
                              {checkedOut.length > 0 && `, ${checkedOut.length} checked out`}
                            </span>
                            {checkedIn.length < totalAssigned && totalAssigned > 0 && (
                              <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                                {totalAssigned - checkedIn.length} member
                                {totalAssigned - checkedIn.length !== 1 ? 's' : ''} never checked in
                              </p>
                            )}
                            {checkedIn.length > checkedOut.length && (
                              <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                                {checkedIn.length - checkedOut.length} member
                                {checkedIn.length - checkedOut.length !== 1 ? 's' : ''} still on shift &mdash; will be
                                checked out automatically at the shift end time
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Manual hours for unattended members */}
                    {(() => {
                      const attendedIds = new Set(allAttendance.map((a) => a.user_id));
                      const unattended = activeAssignments.filter((a) => !attendedIds.has(a.user_id));
                      if (unattended.length === 0) return null;
                      return (
                        <div className="space-y-2 rounded-md border border-amber-500/20 bg-amber-500/5 p-2">
                          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            Add hours for members who didn&apos;t check in
                          </p>
                          <div className="space-y-1.5">
                            {unattended.map((a) => (
                              <div key={a.user_id} className="flex items-center gap-2">
                                <span className="text-theme-text-secondary flex-1 truncate text-sm">
                                  {a.user_name || 'Unknown'}
                                </span>
                                <input
                                  inputMode="decimal"
                                  type="number"
                                  min="0"
                                  max="48"
                                  step="0.5"
                                  placeholder="hrs"
                                  aria-label={`Hours for ${a.user_name || 'Unknown'}`}
                                  value={manualHours[a.user_id] ?? ''}
                                  onChange={(e) =>
                                    setManualHours((prev) => ({
                                      ...prev,
                                      [a.user_id]: e.target.value,
                                    }))
                                  }
                                  className="form-input w-20 px-2 py-1 text-right text-sm"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Call count */}
                    {shift.call_count !== undefined && shift.call_count !== null && (
                      <div className="card flex items-center gap-2 p-2">
                        <FileText className="text-theme-text-muted h-4 w-4 shrink-0" />
                        <span className="text-theme-text-secondary">
                          {shift.call_count} call{shift.call_count !== 1 ? 's' : ''} recorded
                        </span>
                      </div>
                    )}

                    {/* Staffing advisory — noted so an understaffed shift is on the record */}
                    {(() => {
                      const target = hasApparatusPositions ? apparatusPositions.length : (shift.min_staffing ?? 0);
                      if (!(target > 0 && isShortHanded)) return null;
                      return (
                        <div className="flex items-start gap-2 rounded-md border border-amber-500/20 bg-amber-500/10 p-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-600" />
                          <span className="text-amber-700 dark:text-amber-400">
                            Recorded warning (does not block close-out): ran understaffed — {crewStrength} of {target}{' '}
                            positions filled.
                          </span>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Pass-down handoff for the next crew */}
                  <div>
                    <label htmlFor="pass-down" className="text-theme-text-secondary mb-1 block text-xs font-medium">
                      Pass-down to next crew (optional)
                    </label>
                    <textarea
                      id="pass-down"
                      rows={2}
                      value={passDownNotes}
                      onChange={(e) => setPassDownNotes(e.target.value)}
                      placeholder="Apparatus issues, ongoing incidents, staffing notes…"
                      className={inputCls}
                    />
                  </div>

                  <TraineeReportGate shiftId={shift.id} onChange={setReportGate} />

                  {/* Enforcement ON: block, or override with a logged reason.
                      Also offered when the status could not be read — the server
                      is the authority and may refuse, and without the control
                      here the officer has no route through it. Offered, not
                      demanded: an unknown status does not set `overrideBlocked`,
                      so a department whose checks are in fact complete is not
                      made to record a reason for nothing. */}
                  {(hasIncompleteEquipmentChecks || checksUnknown) && requireEndOfShiftChecks && (
                    <div className="space-y-2 rounded-md border border-red-500/20 bg-red-500/5 p-2">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-red-700 dark:text-red-300">
                        <input
                          type="checkbox"
                          checked={overrideChecks}
                          onChange={(e) => setOverrideChecks(e.target.checked)}
                          className="border-theme-surface-border rounded"
                        />
                        {checksUnknown && !hasIncompleteEquipmentChecks
                          ? 'Finalize anyway, without knowing the equipment check status'
                          : 'Finalize anyway, with equipment checks outstanding'}
                      </label>
                      {overrideChecks && (
                        <>
                          <input
                            type="text"
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                            placeholder="Why are the checks outstanding?"
                            aria-label="Reason for closing out with checks outstanding"
                            className={inputCls}
                          />
                          {overrideReason.trim().length === 0 && (
                            <p className="text-xs text-red-600 dark:text-red-300">
                              A reason is required — it goes on the shift&apos;s record.
                            </p>
                          )}
                        </>
                      )}
                      {!overrideChecks && (
                        <p className="text-xs text-red-600 dark:text-red-300">
                          {checksUnknown && !hasIncompleteEquipmentChecks
                            ? 'If the server refuses this close-out, check the box above to override.'
                            : 'Complete the outstanding checks, or check the box above to override.'}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Enforcement OFF (default): allow, but surface the feature. */}
                  {hasIncompleteEquipmentChecks && !requireEndOfShiftChecks && (
                    <div className="space-y-1 rounded-md border border-sky-500/20 bg-sky-500/5 p-2">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-300">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        Some end-of-shift equipment checks aren&apos;t complete.
                      </p>
                      <p className="text-theme-text-muted text-xs">
                        You can still finalize. Departments can{' '}
                        <strong>require end-of-shift checks before finalizing</strong> so every apparatus is verified
                        ready and accountability is documented
                        {canManage
                          ? ' — turn it on in Scheduling Administration → Settings → General, under Shift close-out rules.'
                          : '. Ask an admin to enable it in Scheduling Settings.'}
                      </p>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      onClick={() => setShowFinalizeChecklist(false)}
                      className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        void handleFinalize();
                      }}
                      disabled={pending.finalizing || overrideBlocked}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-green-800 disabled:opacity-50"
                    >
                      {pending.finalizing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      Close out {noun}
                    </button>
                  </div>
                </div>
              )}

              {/* Finalized badge */}
              {shift.is_finalized && (
                <div className="space-y-2 rounded-lg border border-green-500/20 bg-green-500/10 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-green-700 dark:text-green-600" />
                    <span className="text-sm font-medium text-green-700 dark:text-green-400">
                      {Noun} finalized
                      {shift.finalized_at
                        ? ` on ${formatDateCustom(new Date(shift.finalized_at), { month: 'short', day: 'numeric', year: 'numeric' }, tz)}`
                        : ''}
                    </span>
                    {canManageShift && !showReopenConfirm && (
                      <button
                        onClick={() => setShowReopenConfirm(true)}
                        className="text-theme-text-muted hover:text-theme-text-primary ml-auto text-xs underline"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                  {showReopenConfirm && (
                    <div className="space-y-2">
                      <input
                        aria-label="Reason for reopening"
                        type="text"
                        value={reopenReason}
                        onChange={(e) => setReopenReason(e.target.value)}
                        placeholder="Reason for reopening (logged)"
                        className={inputCls}
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => {
                            setShowReopenConfirm(false);
                            setReopenReason('');
                          }}
                          className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => {
                            void handleReopen();
                          }}
                          disabled={pending.finalizing}
                          className="rounded-lg bg-amber-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50"
                        >
                          Reopen {noun}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Edit Form */}
              {isEditing && (
                <div className="space-y-3 rounded-lg border border-violet-500/20 bg-violet-500/5 p-4">
                  <h3 className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit {Noun}
                  </h3>
                  <div>
                    <label
                      htmlFor="edit-shift-date"
                      className="text-theme-text-secondary mb-1 block text-xs font-medium"
                    >
                      {Noun} Date
                    </label>
                    <input
                      id="edit-shift-date"
                      type="date"
                      value={editForm.shift_date}
                      onChange={(e) => setEditForm((p) => ({ ...p, shift_date: e.target.value }))}
                      className={inputCls}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="edit-start-time"
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                      >
                        Start Time
                      </label>
                      <TimeQuarterHour
                        id="edit-start-time"
                        aria-label="Start Time"
                        value={editForm.start_time}
                        onChange={(e) => setEditForm((p) => ({ ...p, start_time: e.target.value }))}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="edit-end-time"
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                      >
                        End Time
                      </label>
                      <TimeQuarterHour
                        id="edit-end-time"
                        aria-label="End Time"
                        value={editForm.end_time}
                        onChange={(e) => setEditForm((p) => ({ ...p, end_time: e.target.value }))}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  {editForm.end_time && (
                    <div>
                      <label
                        htmlFor="edit-end-date"
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                      >
                        Ends On
                      </label>
                      <input
                        id="edit-end-date"
                        type="date"
                        min={editFirstEndDate}
                        value={editEndDate}
                        onChange={(e) => {
                          const days = calendarDaysBetween(e.target.value, editFirstEndDate);
                          setEditForm((p) => ({ ...p, extra_days: Math.max(days || 0, 0) }));
                        }}
                        className={inputCls}
                      />
                    </div>
                  )}
                  {apparatusList.length > 0 && (
                    <div>
                      <label
                        htmlFor="edit-apparatus"
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                      >
                        <span className="flex items-center gap-1">
                          <Truck className="h-3 w-3" aria-hidden="true" /> Apparatus
                        </span>
                      </label>
                      <select
                        id="edit-apparatus"
                        value={editForm.apparatus_id}
                        onChange={(e) => setEditForm((p) => ({ ...p, apparatus_id: e.target.value }))}
                        className={inputCls}
                      >
                        <option value="">No specific apparatus</option>
                        {/* A retired vehicle is not in the list. Without a row of its own the
                        box read "No specific apparatus" while the shift kept it. */}
                        {editForm.apparatus_id && !apparatusList.some((a) => a.id === editForm.apparatus_id) && (
                          <option value={editForm.apparatus_id}>
                            {(editForm.apparatus_id === shift.apparatus_id &&
                              (shift.apparatus_unit_number || shift.apparatus_name)) ||
                              'Current apparatus'}{' '}
                            (no longer in service)
                          </option>
                        )}
                        {apparatusList.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.unit_number} — {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label
                      htmlFor="edit-min-staffing"
                      className="text-theme-text-secondary mb-1 block text-xs font-medium"
                    >
                      <span className="flex items-center gap-1">
                        <Users className="h-3 w-3" /> Minimum staffing
                      </span>
                    </label>
                    <input
                      inputMode="decimal"
                      id="edit-min-staffing"
                      type="number"
                      min="0"
                      max="99"
                      value={editForm.min_staffing}
                      onChange={(e) => setEditForm((p) => ({ ...p, min_staffing: e.target.value }))}
                      placeholder="Target crew size"
                      className={inputCls}
                    />
                    <p className="text-theme-text-muted mt-1 text-xs">
                      Overrides the template/apparatus target for this shift.
                    </p>
                  </div>
                  <div>
                    <label htmlFor="edit-color" className="text-theme-text-secondary mb-1 block text-xs font-medium">
                      <span className="flex items-center gap-1">
                        <Palette className="h-3 w-3" aria-hidden="true" /> Color
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="edit-color"
                        type="color"
                        value={editForm.color || '#8b5cf6'}
                        onChange={(e) => setEditForm((p) => ({ ...p, color: e.target.value }))}
                        className="border-theme-input-border h-8 w-8 cursor-pointer rounded-sm border bg-transparent p-0"
                      />
                      <span className="text-theme-text-muted text-xs">{editForm.color || 'Default'}</span>
                      {editForm.color && (
                        <button
                          type="button"
                          onClick={() => setEditForm((p) => ({ ...p, color: '' }))}
                          className="text-theme-text-muted hover:text-theme-text-primary text-xs"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <label htmlFor="edit-notes" className="text-theme-text-secondary mb-1 block text-xs font-medium">
                      Notes
                    </label>
                    <textarea
                      id="edit-notes"
                      value={editForm.notes}
                      onChange={(e) => setEditForm((p) => ({ ...p, notes: e.target.value }))}
                      rows={2}
                      placeholder={`${Noun} notes`}
                      className={inputCls + ' resize-none'}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="edit-shift-officer"
                      className="text-theme-text-secondary mb-1 block text-xs font-medium"
                    >
                      {officerLabel}
                    </label>
                    <select
                      id="edit-shift-officer"
                      value={editForm.shift_officer_id}
                      onChange={(e) => setEditForm((p) => ({ ...p, shift_officer_id: e.target.value }))}
                      className={inputCls}
                    >
                      <option value="">No {officerLabel.toLowerCase()}</option>
                      {editForm.shift_officer_id && !memberOptions.some((m) => m.id === editForm.shift_officer_id) && (
                        <option value={editForm.shift_officer_id}>
                          {(editForm.shift_officer_id === shift.shift_officer_id && shift.shift_officer_name) ||
                            `Current ${officerLabel.toLowerCase()}`}
                        </option>
                      )}
                      {memberOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    {memberOptions.length === 0 && pending.loadingMembers && (
                      <p className="text-theme-text-muted mt-1 text-xs">Loading members…</p>
                    )}
                  </div>
                  <PositionListEditor
                    structured
                    positions={editForm.positions}
                    onChangeStructured={(positions) => setEditForm((p) => ({ ...p, positions }))}
                    availablePositions={BUILTIN_POSITIONS}
                    label="Positions"
                    addButtonLabel="Add position"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => setIsEditing(false)}
                      className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => {
                        void handleSaveEdit();
                      }}
                      disabled={pending.saving}
                      className="flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-1.5 text-sm text-white hover:bg-violet-800 disabled:opacity-50"
                    >
                      {pending.saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save
                    </button>
                  </div>
                </div>
              )}

              {shift.apparatus_unavailable && (
                <ApparatusUnavailableNotice
                  unitLabel={shift.apparatus_unit_number || shift.apparatus_name || 'This apparatus'}
                  unavailable={shift.apparatus_unavailable}
                />
              )}

              {/* Time & Info */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                <div className="bg-theme-surface-hover/50 flex items-center gap-3 rounded-lg p-3">
                  <Clock className="h-5 w-5 text-violet-500" />
                  <div>
                    <p className="text-theme-text-muted text-xs">Time</p>
                    <p className="text-theme-text-primary text-sm font-medium">
                      {formatTime(shift.start_time, tz)}
                      {shift.end_time ? ` - ${formatTime(shift.end_time, tz)}` : ''}
                    </p>
                  </div>
                </div>
                {(() => {
                  const target = hasApparatusPositions ? apparatusPositions.length : (shift.min_staffing ?? 0);
                  const filled = crewStrength;
                  // Until the roster has loaded, `filled` counts the empty
                  // array the panel starts with: the card read "0 assigned"
                  // in short-staffed amber on every opening, then jumped to
                  // the real figure. Neither colour is claimed until it is
                  // known.
                  // Likewise after a failed load: the empty array is not a crew
                  // of nobody, so neither the count nor its colour is shown.
                  const known = !loading && !loadFailed;
                  const isFull = known && target > 0 && filled >= target;
                  const isShort = known && target > 0 && filled < target;
                  return (
                    <div
                      className={`flex items-center gap-3 rounded-lg p-3 ${
                        isFull ? 'bg-green-500/10' : isShort ? 'bg-amber-500/10' : 'bg-theme-surface-hover/50'
                      }`}
                    >
                      {isFull ? (
                        <CheckCircle2 className="h-5 w-5 text-green-700 dark:text-green-400" />
                      ) : isShort ? (
                        <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-400" />
                      ) : (
                        <Users className="h-5 w-5 text-blue-500" />
                      )}
                      <div>
                        <p className="text-theme-text-muted text-xs">Crew</p>
                        <p className="text-theme-text-primary text-sm font-medium">
                          {loading ? (
                            <>
                              <SkeletonText className="w-24" />
                              <span className="sr-only">Loading crew…</span>
                            </>
                          ) : loadFailed ? (
                            <span className="text-theme-text-muted">Not loaded</span>
                          ) : (
                            <>
                              {filled} assigned
                              {target > 0 && <span className="text-theme-text-muted"> / {target} positions</span>}
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  );
                })()}
                {(shift.apparatus_name || shift.apparatus_unit_number) && (
                  <div className="bg-theme-surface-hover/50 flex items-center gap-3 rounded-lg p-3">
                    <Truck className="h-5 w-5 text-red-500" />
                    <div>
                      <p className="text-theme-text-muted text-xs">Apparatus</p>
                      <p className="text-theme-text-primary text-sm font-medium">
                        {shift.apparatus_unit_number}
                        {shift.apparatus_name ? ` — ${shift.apparatus_name}` : ''}
                      </p>
                    </div>
                  </div>
                )}
                {shift.shift_officer_name && (
                  <div className="bg-theme-surface-hover/50 flex items-center gap-3 rounded-lg p-3">
                    <MapPin className="h-5 w-5 text-green-500" />
                    <div>
                      <p className="text-theme-text-muted text-xs">{officerLabel}</p>
                      <p className="text-theme-text-primary text-sm font-medium">{shift.shift_officer_name}</p>
                    </div>
                  </div>
                )}
              </div>

              {shift.notes && !isEditing && (
                <div className="bg-theme-surface-hover/50 rounded-lg p-3">
                  <p className="text-theme-text-muted mb-1 text-xs">Notes</p>
                  <p className="text-theme-text-primary text-sm">{shift.notes}</p>
                </div>
              )}

              {seatClearance === 'failed' && !loading && !loadFailed && (
                <p className="text-theme-text-muted text-xs" role="status">
                  Medical clearance could not be loaded, so no seat shows whether its member is cleared.
                </p>
              )}

              {/* Crew Board (when apparatus has positions) */}
              {/* The board draws a seat with no assignment as open, so it is
                  drawn only from a crew that loaded: a failed load is not a
                  shift with every seat free. */}
              {hasApparatusPositions && !loading && loadFailed && (
                <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
                  <p>The crew could not be loaded, so who is on this {noun} is not shown.</p>
                  <button type="button" className="btn-secondary btn-sm" onClick={() => setLoadAttempt((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              )}
              {hasApparatusPositions && !loading && !loadFailed && (
                <div>
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
                      {/* A station tour has volunteers and no rig, and a duty
                          shift with seats may have no apparatus assigned: name
                          the unit only when there is one to name. */}
                      {shift.is_outreach ? (
                        <>
                          <Users className="h-4 w-4" aria-hidden="true" /> Volunteers
                        </>
                      ) : (
                        <>
                          <Truck className="h-4 w-4" aria-hidden="true" /> Crew Board
                          {shift.apparatus_unit_number ? ` — ${shift.apparatus_unit_number}` : ''}
                        </>
                      )}
                    </h3>
                    {openPositions.length > 0 && (
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                        {openPositions.length} open
                      </span>
                    )}
                  </div>
                  {/* "Positions from B-5 + shift customizations" described how the
                  list was computed, which is not a fact the crew needs. Name the
                  rig, and say plainly when this shift departs from it. */}
                  {shift.apparatus_id && (
                    <p className="text-theme-text-muted mb-2 text-[10px]">
                      Crew positions for {shift.apparatus_name || shift.apparatus_unit_number || 'this apparatus'}
                      {shift.positions && shift.positions.length > 0 ? ', as set for this shift' : ''}
                    </p>
                  )}
                  <div className="space-y-2">
                    {crewBoard?.map(({ position, required, label, isTraining, assignment, outreachRoleLabel }, i) => (
                      <CrewBoardSlot
                        key={i}
                        position={position}
                        outreachRoleLabel={outreachRoleLabel}
                        label={label}
                        isTraining={isTraining}
                        required={required}
                        assignment={assignment}
                        currentUserId={user?.id}
                        canAssign={canAssign}
                        isPast={isPast}
                        rosterLocked={isRosterLocked}
                        isUserAssigned={isUserAssigned}
                        canSignUp={!isOutreachSheet && !viewerSignupClosed && canSignUpFor(position)}
                        positionOptions={positionOptions}
                        attendanceRecord={assignment ? attendanceByUser.get(assignment.user_id) : undefined}
                        clearance={assignment ? clearanceOf(assignment.id) : undefined}
                        tz={tz}
                        pendingStates={{
                          confirming: pending.confirming,
                          declining: pending.declining,
                          removing: pending.removing,
                          updatingPosition: pending.updatingPosition,
                          signingUp: pending.signingUp,
                        }}
                        onConfirm={(id) => {
                          void handleConfirm(id);
                        }}
                        onDecline={(id) => {
                          void handleDecline(id);
                        }}
                        onRemove={(id) => {
                          void handleRemove(id);
                        }}
                        onPositionChange={(id, newPos, curPos) => {
                          void handlePositionChange(id, newPos, curPos);
                        }}
                        onAssignToPosition={openAssignFormForPosition}
                        onSignup={(pos) => {
                          void handleSignup(pos);
                        }}
                      />
                    ))}
                  </div>

                  {showNoClaimableSeatNote && (
                    <p className="text-theme-text-muted mt-2 text-xs">
                      None of the open seats match your rank, qualifications or completed training, so there is none for
                      you to claim. If that seems wrong, ask a scheduling admin to check your rank and qualifications,
                      or the positions on this shift.
                    </p>
                  )}

                  {/* Extra assignments (not matching apparatus positions) */}
                  {extraAssignments.length > 0 && (
                    <div className="mt-4">
                      <h4 className="text-theme-text-secondary mb-2 text-sm font-medium">Additional Crew</h4>
                      <div className="space-y-2">{extraAssignments.map(renderAssignmentRow)}</div>
                    </div>
                  )}
                </div>
              )}

              {/* Standard Crew Roster (no apparatus positions) */}
              {!hasApparatusPositions && (
                <div>
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
                      <Users className="h-4 w-4" /> Crew Roster
                    </h3>
                    {canAssignNow && !isPast && (
                      <button
                        onClick={() => setShowAssignForm(!showAssignForm)}
                        className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-400"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" /> Assign someone
                      </button>
                    )}
                  </div>

                  {loading ? (
                    <div className="flex items-center justify-center py-8" role="status" aria-live="polite">
                      <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
                    </div>
                  ) : loadFailed ? (
                    <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
                      <p>The crew could not be loaded, so who is on this {noun} is not shown.</p>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => setLoadAttempt((n) => n + 1)}
                      >
                        Try again
                      </button>
                    </div>
                  ) : crewAssignments.length === 0 ? (
                    <div className="border-theme-surface-border rounded-lg border border-dashed py-6 text-center">
                      <Users className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
                      <p className="text-theme-text-muted text-sm">No crew assigned yet</p>
                      <p className="text-theme-text-muted mt-1 text-xs">
                        {canAssign
                          ? 'Use “Assign someone” above to add another member, or sign yourself up below.'
                          : `Sign yourself up below to join this ${noun}.`}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">{crewAssignments.map(renderAssignmentRow)}</div>
                  )}
                </div>
              )}

              {!loading && !loadFailed && !isOutreachSheet && (
                <TrainingSeatsSection
                  trainingSeats={trainingSeats}
                  trainees={traineeAssignments}
                  crew={crewAssignments}
                  shiftSeats={apparatusPositions.map((slot) => slot.position)}
                  spareSeats={shift.spare_seats ?? null}
                  seatsShort={shift.seats_short ?? 0}
                  seatsOnBoard={hasApparatusPositions}
                  canManageSeats={canAssignNow && !isPast && !isRosterLocked && !isCancelled}
                  // The server's own verdict for this viewer: once the member
                  // signup window has closed the API refuses, so no button.
                  canSelfSignUp={!isPast && !isRosterLocked && !isCancelled && !isUserAssigned && !viewerSignupClosed}
                  canSignUpFor={canSignUpFor}
                  signingUp={pending.signingUp}
                  onSignup={(seat) => {
                    void handleSignup(seat);
                  }}
                  onAssign={canAssignNow ? openAssignFormForPosition : undefined}
                  onSetSeats={handleSetTrainingSeats}
                  onMove={handleMoveToTrainingSeat}
                  onSetEvaluator={canAssignNow ? handleSetTrainingEvaluator : undefined}
                  renderAssignmentRow={renderAssignmentRow}
                />
              )}

              {/* Admin Assign Form — with member search dropdown */}
              {canAssignNow && (showAssignForm || showBulkAssign || (hasApparatusPositions && !isPast)) && (
                <>
                  {!showAssignForm && !showBulkAssign && hasApparatusPositions && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setShowAssignForm(true)}
                        className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-400"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" /> Assign someone
                      </button>
                      {/* Not until the roster has loaded: before then every seat
                          reads as open, so the label overstated the gap and the
                          form it opens offered seats already taken. */}
                      {/* Not on an outreach sheet: each seat needs a role, which a bulk fill cannot choose. */}
                      {!loading && !isOutreachSheet && openPositions.length > 1 && (
                        <button
                          onClick={openBulkAssign}
                          className="flex items-center gap-1 rounded-lg border border-violet-500/20 px-2.5 py-1.5 text-xs text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-400"
                        >
                          <Users className="h-3.5 w-3.5" /> Fill All Open ({openPositions.length})
                        </button>
                      )}
                    </div>
                  )}
                  {showAssignForm && (
                    <div
                      ref={assignFormRef}
                      className="border-theme-surface-border bg-theme-surface-hover/30 space-y-3 rounded-lg border p-4"
                    >
                      <h4 className="text-theme-text-primary text-sm font-medium">Assign someone to this {noun}</h4>
                      {/* Step 1: Position selection — or, on an outreach sheet, the role */}
                      {isOutreachSheet ? (
                        <div>
                          <label
                            htmlFor="assign-outreach-role"
                            className="text-theme-text-secondary mb-1 block text-xs font-medium"
                          >
                            Role
                          </label>
                          {assignOutreachRole ? (
                            <select
                              id="assign-outreach-role"
                              value={assignOutreachRole.role}
                              onChange={(e) => setAssignRole(e.target.value)}
                              className={inputCls}
                            >
                              {openOutreachRoles.map((r) => (
                                <option key={r.role} value={r.role}>
                                  {r.label} ({r.remaining} needed)
                                </option>
                              ))}
                            </select>
                          ) : (
                            <p className="text-theme-text-muted text-xs">Every role on this sheet is filled.</p>
                          )}
                        </div>
                      ) : (
                        <div>
                          <label
                            htmlFor="assign-position"
                            className="text-theme-text-secondary mb-1 block text-xs font-medium"
                          >
                            Position
                          </label>
                          <select
                            id="assign-position"
                            value={assignForm.position}
                            onChange={(e) => {
                              const position = e.target.value;
                              setAssignForm((p) => ({
                                ...p,
                                position,
                                user_id: canFill(p.user_id, position) ? p.user_id : '',
                              }));
                            }}
                            className={inputCls}
                          >
                            {positionOptions.map(([val, label]) => {
                              const isOpen = openPositions.includes(val);
                              return (
                                <option key={val} value={val}>
                                  {label}
                                  {isOpen ? ' (open)' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      )}
                      {/* Step 2: Member search + select */}
                      <div>
                        <label
                          htmlFor="assign-member-search"
                          className="text-theme-text-secondary mb-1 block text-xs font-medium"
                        >
                          Member
                        </label>
                        <input
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          id="assign-member-search"
                          type="text"
                          aria-label="Search members"
                          placeholder="Search members…"
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                          className={inputCls}
                        />
                        {pending.loadingMembers ? (
                          <div
                            className="text-theme-text-muted mt-2 flex items-center gap-2 text-xs"
                            role="status"
                            aria-live="polite"
                          >
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Loading members…
                          </div>
                        ) : (
                          <select
                            aria-label="Select a member"
                            value={assignForm.user_id}
                            onChange={(e) => setAssignForm((p) => ({ ...p, user_id: e.target.value }))}
                            className={inputCls + ' mt-2'}
                            size={Math.min(filteredMembers.length + 1, 6)}
                          >
                            <option value="">Select a member</option>
                            {filteredMembers.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                                {leaveRequestedIds.has(m.id) ? ' — leave requested' : ''}
                              </option>
                            ))}
                          </select>
                        )}
                        {assignForm.user_id && leaveRequestedIds.has(assignForm.user_id) && (
                          <p className="text-theme-alert-warning-text mt-1 text-xs" role="status">
                            Leave requested: this member has asked for leave covering this date, and it is not decided
                            yet. You can still assign them; if the leave is approved, the assignment is dropped.
                          </p>
                        )}
                      </div>
                      {/* Step 3: Training slot (optional) */}
                      {canMarkTrainingSlot && (
                        <div className="border-theme-surface-border/60 border-t pt-1">
                          <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-xs font-medium">
                            <input
                              type="checkbox"
                              checked={assignForm.is_training}
                              onChange={(e) => setAssignForm((p) => ({ ...p, is_training: e.target.checked }))}
                              className="border-theme-surface-border rounded"
                            />
                            Training position (supervised rider)
                          </label>
                          {assignForm.is_training && (
                            <div className="mt-2 space-y-2 pl-6">
                              <div>
                                <label
                                  htmlFor="assign-training-program"
                                  className="text-theme-text-muted mb-1 block text-xs"
                                >
                                  Program (optional)
                                </label>
                                <select
                                  id="assign-training-program"
                                  value={assignForm.training_program_id}
                                  onChange={(e) =>
                                    setAssignForm((p) => ({ ...p, training_program_id: e.target.value }))
                                  }
                                  className={inputCls}
                                >
                                  <option value="">— No program link —</option>
                                  {trainingPrograms.map((prog) => (
                                    <option key={prog.id} value={prog.id}>
                                      {prog.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label
                                  htmlFor="assign-training-evaluator"
                                  className="text-theme-text-muted mb-1 block text-xs"
                                >
                                  Evaluating officer (optional)
                                </label>
                                <select
                                  id="assign-training-evaluator"
                                  value={assignForm.training_evaluator_id}
                                  onChange={(e) =>
                                    setAssignForm((p) => ({ ...p, training_evaluator_id: e.target.value }))
                                  }
                                  className={inputCls}
                                >
                                  <option value="">— Finalizing officer —</option>
                                  {memberOptions.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <p className="text-theme-text-muted text-xs">
                                A draft training report is created for this member when the shift is finalized.
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => {
                            setShowAssignForm(false);
                            setMemberSearch('');
                          }}
                          className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => {
                            void handleAssign();
                          }}
                          disabled={
                            pending.assigning || !assignForm.user_id || (isOutreachSheet && !assignOutreachRole)
                          }
                          className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm text-white hover:bg-violet-800 disabled:opacity-50"
                        >
                          {pending.assigning ? 'Assigning…' : 'Assign'}
                        </button>
                      </div>
                    </div>
                  )}
                  {/* Bulk Assignment Panel */}
                  {showBulkAssign && (
                    <div
                      ref={assignFormRef}
                      className="border-theme-surface-border bg-theme-surface-hover/30 space-y-3 rounded-lg border p-4"
                    >
                      <h4 className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                        <Users className="h-4 w-4" aria-hidden="true" /> Fill Open Positions
                      </h4>
                      <p className="text-theme-text-muted text-xs">Select a member for each open position.</p>
                      <div className="space-y-2">
                        {openSeats.map(({ seat, position: pos }, row) => {
                          // Two open seats of one position are numbered, so each
                          // row and its select can be told apart.
                          const sameKind = openPositions.filter((p) => p === pos).length;
                          const ordinal = openPositions.slice(0, row + 1).filter((p) => p === pos).length;
                          const label = sameKind > 1 ? `${positionLabel(pos)} ${ordinal}` : positionLabel(pos);
                          return (
                            <div key={seat} className="flex items-center gap-2">
                              <span className="text-theme-text-secondary w-24 shrink-0 text-xs font-medium capitalize">
                                {label}
                              </span>
                              <select
                                aria-label={`Member for ${label}`}
                                value={bulkAssignments[seat] ?? ''}
                                onChange={(e) => setBulkPick(seat, e.target.value)}
                                className={inputCls + ' py-1.5 text-xs'}
                              >
                                <option value="">— skip —</option>
                                {memberOptions
                                  .filter((m) => canFill(m.id, pos))
                                  .map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.label}
                                    </option>
                                  ))}
                              </select>
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => setShowBulkAssign(false)}
                          className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => {
                            void handleBulkAssign();
                          }}
                          disabled={pending.bulkAssigning || bulkSelections.length === 0}
                          className="rounded-lg bg-violet-700 px-3 py-1.5 text-sm text-white hover:bg-violet-800 disabled:opacity-50"
                        >
                          {pending.bulkAssigning
                            ? 'Assigning…'
                            : `Assign ${bulkSelections.length} ${bulkSelections.length === 1 ? 'Member' : 'Members'}`}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Leadership's escape hatch once the department's cutoff has passed.
              Offered only to somebody who can seat crew, and only when there
              is something to reopen — a scheduling admin is never bound by the
              window, so they have nothing to open. That exemption has to be
              its own gate: `rosterLocked` returns false for an admin and
              `memberSignupClosed` is non-null on any old shift, so without
              `!canManage` the banner reappeared for exactly the viewer the
              comment says it is not for, and the bounded endpoint refused the
              click.

              Withdrawn once the roster locks. "Reopen it if you are a body
              short and somebody can still get here" is a sentence about a
              shift under way; on one that ran three weeks ago it offered to
              admit a member to a crew that has long since gone home, and the
              server used to let it. */}
              {canAssign &&
                !canManage &&
                !isCancelled &&
                !shift.is_finalized &&
                !isRosterLocked &&
                (lateSignupOpen || viewerSignupClosed || memberSignupClosed) && (
                  <div className={lateSignupOpen ? 'alert-warning' : 'alert-info'}>
                    {lateSignupOpen ? (
                      <>
                        <p className="text-theme-text-primary text-sm font-bold">
                          Late signup is open until{' '}
                          {formatTime(
                            lateSignupUntil === null ? undefined : new Date(lateSignupUntil).toISOString(),
                            tz
                          )}
                        </p>
                        <p className="text-theme-text-secondary mt-0.5 text-xs">
                          Members can claim a seat on this {noun} until then, and so can you.
                        </p>
                        <button
                          type="button"
                          disabled={pending.lateSignup}
                          onClick={() => {
                            void handleCloseLateSignup();
                          }}
                          className="btn-secondary btn-sm mt-2.5 rounded-lg px-3 font-semibold"
                        >
                          Close it now
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="text-theme-text-primary text-sm font-bold">Signup is closed for this {noun}</p>
                        <p className="text-theme-text-secondary mt-0.5 text-xs">
                          {viewerSignupClosed ?? memberSignupClosed} Reopen it if you are short-handed and someone can
                          still get here.
                        </p>
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {LATE_SIGNUP_MINUTES.map((minutes) => (
                            <button
                              key={minutes}
                              type="button"
                              disabled={pending.lateSignup}
                              onClick={() => {
                                void handleOpenLateSignup(minutes);
                              }}
                              className="btn-secondary btn-sm rounded-lg px-3 font-semibold"
                            >
                              Reopen for {minutes} min
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

              {/* Signup closed and nothing this member can do about it. Named
              rather than left as a missing block — a panel that silently drops
              its only action reads as a broken page. */}
              {!canAssign && !isPast && !isUserAssigned && memberSignupClosed && (
                <p className="text-theme-text-muted border-theme-surface-border rounded-lg border border-dashed px-3 py-3 text-center text-[13px]">
                  {memberSignupClosed} Ask a duty officer to add you.
                </p>
              )}

              {/* Sign Up for a role on a community outreach sheet */}
              {isOutreachSheet && !isPast && !isUserAssigned && !memberSignupClosed && (
                <div className="rounded-lg border border-dashed border-violet-500/30 bg-violet-500/5 p-4">
                  <h3 className="text-theme-text-primary mb-2 flex items-center gap-2 text-sm font-semibold">
                    <UserPlus className="h-4 w-4 text-violet-500" aria-hidden="true" /> Sign yourself up for this event
                  </h3>
                  <ul className="mb-3 space-y-1 text-sm">
                    {outreachRoles.map((r) => (
                      <li key={r.role} className="flex justify-between gap-3">
                        <span className="text-theme-text-primary">{r.label}</span>
                        <span className="text-theme-text-secondary">
                          {r.filled} of {r.total}
                          {r.remaining > 0 ? ` — ${r.remaining} still needed` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <OutreachRoleSignup
                    shiftId={shift.id}
                    roles={outreachRoles}
                    onSignedUp={async () => {
                      await refreshAssignments();
                      onRefresh?.();
                    }}
                  />
                </div>
              )}

              {/* Sign Up (for members not yet assigned — non-apparatus mode) */}
              {!isOutreachSheet &&
                !hasApparatusPositions &&
                !isPast &&
                !isUserAssigned &&
                !eligibilityLoading &&
                !memberSignupClosed && (
                  <div className="rounded-lg border border-dashed border-violet-500/30 bg-violet-500/5 p-4">
                    <h3 className="text-theme-text-primary mb-2 flex items-center gap-2 text-sm font-semibold">
                      <UserPlus className="h-4 w-4 text-violet-500" aria-hidden="true" /> Sign yourself up for this
                      shift
                    </h3>
                    {signupOptions.length === 0 ? (
                      <p className="text-theme-text-muted text-xs">
                        No position on this shift matches your rank, qualifications or completed training. If that seems
                        wrong, ask a scheduling admin to check your rank and qualifications, or the positions on this
                        shift.
                      </p>
                    ) : (
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Position to sign up for"
                          value={signupPosition}
                          onChange={(e) => setSignupPosition(e.target.value)}
                          className={'flex-1 ' + inputCls}
                        >
                          {signupOptions.map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => {
                            void handleSignup();
                          }}
                          disabled={pending.signingUp}
                          className="inline-flex items-center gap-1 rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50"
                        >
                          {pending.signingUp ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <UserPlus className="h-4 w-4" aria-hidden="true" />
                          )}
                          Sign myself up
                        </button>
                      </div>
                    )}
                  </div>
                )}

              {/* Sign Up confirmation for already-assigned members */}
              {isUserAssigned && (
                <div className="space-y-2 rounded-lg border border-green-500/20 bg-green-500/5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-green-700 dark:text-green-400" />
                      <p className="text-sm text-green-700 dark:text-green-400">You are assigned to this {noun}</p>
                    </div>
                    {/* `isPast` alone is day-granular, so on a shift that ended at
                    seven this stayed offered until midnight — beside the very
                    line reporting the hours it would have deleted — and on an
                    overnight shift it vanished at midnight while the crew was
                    still out. Once the grace period is known the roster lock
                    answers to the minute; `isPast` is only the fallback. */}
                    {(settingsLoaded || !isPast) && !isRosterLocked && !shift.is_finalized && (
                      <button
                        onClick={() => {
                          void handleWithdraw();
                        }}
                        disabled={pending.withdrawing}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                        title={`Withdraw from this ${noun}`}
                        aria-label={`Withdraw from this ${noun}`}
                      >
                        {pending.withdrawing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserMinus className="h-3.5 w-3.5" />
                        )}
                        Withdraw
                      </button>
                    )}
                  </div>

                  {/* Check-in / Check-out buttons */}
                  {!shift.is_finalized && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center gap-2">
                        {!myAttendance?.checked_in_at ? (
                          <button
                            onClick={() => {
                              void handleCheckIn();
                            }}
                            /* `=== false` deliberately: a shift handed in from
                            a list response carries no verdict, and the server
                            refuses either way, so unknown leaves the button
                            offered rather than blocking a check-in it would
                            have accepted. */
                            disabled={checkingIn || shift.checkin_open === false}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-green-800 disabled:opacity-50"
                          >
                            {checkingIn ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <LogIn className="h-3.5 w-3.5" />
                            )}
                            Check In
                          </button>
                        ) : !myAttendance?.checked_out_at ? (
                          <>
                            <span className="text-xs text-green-700 dark:text-green-400">
                              Checked in at {formatTime(myAttendance.checked_in_at, tz)}
                            </span>
                            <button
                              onClick={() => {
                                void handleCheckOut();
                              }}
                              disabled={checkingOut}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-red-800 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-900 disabled:opacity-50"
                            >
                              {checkingOut ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <LogOut className="h-3.5 w-3.5" />
                              )}
                              Check Out
                            </button>
                          </>
                        ) : (
                          <span className="text-theme-text-muted text-xs">
                            {formatHours((myAttendance.duration_minutes ?? 0) / 60)} hrs recorded
                          </span>
                        )}
                      </div>
                      {/* Why the button is unavailable, in the server's own
                      words. Shown only before an arrival is recorded: once
                      somebody is checked in, a closed window is the state of
                      the shift rather than an obstacle in front of them. */}
                      {shift.checkin_closed_reason && !myAttendance?.checked_in_at && (
                        <p className="text-xs text-amber-700 dark:text-amber-400">{shift.checkin_closed_reason}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Platoon roster: who's on, on leave, or available to fill in */}
              {platoonsEnabled && shift.platoon && platoonRoster.length > 0 && (
                <div>
                  <h3 className="text-theme-text-primary mb-2 text-sm font-semibold">Platoon {shift.platoon} Roster</h3>
                  <div className="space-y-1.5">
                    {platoonRoster.map((entry) => {
                      const badge =
                        entry.status === 'assigned'
                          ? {
                              label: 'On shift',
                              cls: 'bg-green-500/10 text-green-800 dark:text-green-300 border-green-500/20',
                            }
                          : entry.status === 'on_leave'
                            ? {
                                label: 'On leave',
                                cls: 'bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/20',
                              }
                            : entry.status === 'time_off'
                              ? {
                                  label: 'Time off',
                                  cls: 'bg-theme-surface-hover text-theme-text-secondary border-theme-surface-border',
                                }
                              : entry.status === 'not_cleared'
                                ? {
                                    label: 'Not cleared to staff',
                                    cls: 'bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/20',
                                  }
                                : {
                                    label: 'Available',
                                    cls: 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border',
                                  };
                      const canFillIn = entry.status === 'available' && canAssignNow && !shift.is_finalized;
                      return (
                        <div
                          key={entry.user_id}
                          className="border-theme-surface-border flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5"
                        >
                          <span className="text-theme-text-primary truncate text-sm">{entry.user_name}</span>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                              {badge.label}
                            </span>
                            {canFillIn && (
                              <button
                                onClick={() => {
                                  void handleAssignFromRoster(entry.user_id);
                                }}
                                disabled={pending.assigningRoster}
                                className="rounded-md bg-violet-700 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-violet-800 disabled:opacity-50"
                              >
                                Assign
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-theme-text-muted mt-1.5 text-[11px]">
                    Members on leave free up a spot — assign an available member or hold someone over to cover.
                  </p>
                </div>
              )}

              {/* Calls logged during this shift */}
              <div className="pt-1">
                <ShiftCallsSection
                  shiftId={shift.id}
                  canManage={canManageShift && !shift.is_finalized}
                  // Only a department on `detailed` tracking logs individual
                  // calls; count-only records a number in the close-out wizard
                  // above, and `off` records none. The backend has always
                  // refused the write in the other two modes, so rendering the
                  // form there offered an action that could only 400.
                  canLog={callTrackingMode === 'detailed'}
                  tz={tz}
                  onChange={() => {
                    void refreshAssignments();
                    onRefresh?.();
                  }}
                />
              </div>

              {/* QR Code for apparatus check-in (officers) */}
              {(canAssign || canManage) && shift.apparatus_id && (
                <div>
                  <button
                    onClick={() => setShowQR(!showQR)}
                    className="text-theme-text-muted hover:text-theme-text-primary inline-flex items-center gap-1.5 text-xs transition-colors"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    {showQR ? 'Hide' : 'Show'} Check-In QR Code
                  </button>
                  {showQR && (
                    <div className="border-theme-surface-border mt-2 inline-block rounded-lg border bg-white p-4">
                      <QRCodeSVG
                        value={buildShiftCheckInUrl({ apparatusId: shift.apparatus_id })}
                        size={200}
                        level="M"
                        includeMargin
                      />
                      <p className="mt-2 text-center text-xs text-gray-500">
                        {shift.apparatus_name || shift.apparatus_unit_number || 'Apparatus'} &mdash; permanent code
                      </p>
                      <button
                        onClick={() => {
                          window.open(
                            `/scheduling/checkin/print?apparatus=${shift.apparatus_id}&name=${encodeURIComponent(shift.apparatus_name || shift.apparatus_unit_number || 'Apparatus')}&autoprint=1`,
                            '_blank'
                          );
                        }}
                        className="mt-2 w-full text-xs text-violet-600 hover:underline dark:text-violet-400"
                      >
                        Print QR Card
                      </button>
                    </div>
                  )}
                  {showQR && canWriteApparatusTags && (
                    <NfcTagWriter
                      url={buildShiftCheckInUrl({ apparatusId: shift.apparatus_id })}
                      targetLabel={shift.apparatus_name || shift.apparatus_unit_number || 'this apparatus'}
                      actionNoun="shift check-in"
                    />
                  )}
                </div>
              )}

              {/* Declined / Removed Members (admin visibility) */}
              {(canAssign || canManage) && inactiveAssignments.length > 0 && (
                <div className="opacity-60">
                  <h3 className="text-theme-text-muted mb-2 text-xs font-medium tracking-wide uppercase">
                    Declined / Removed ({inactiveAssignments.length})
                  </h3>
                  <div className="space-y-1.5">
                    {inactiveAssignments.map((a) => (
                      <div
                        key={a.id}
                        className="border-theme-surface-border bg-theme-surface-hover/20 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-sm"
                      >
                        <span className="text-theme-text-muted line-through">{a.user_name || 'Unknown'}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium capitalize ${ASSIGNMENT_STATUS_COLORS[a.status || 'declined'] || ASSIGNMENT_STATUS_COLORS.declined}`}
                        >
                          {a.status || 'declined'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Actions — checklists and shift report */}
              {(() => {
                const shiftEnded = shift.end_time && new Date(shift.end_time).getTime() <= Date.now();
                // The officer on the rig files the shift's reports, so only they
                // are offered the button. Shown to everyone with scheduling
                // rights it read as something a regular member could do, and
                // most of them cannot; leadership still files from the Shift
                // Reports tab.
                const showReportBtn = shiftEnded && isShiftOfficer;
                const showChecklistLink = equipmentCheckSummaries.some((s) => !isShiftCheckCompleted(s));

                if (!showReportBtn && !showChecklistLink) return null;

                return (
                  <div className="flex flex-wrap gap-2">
                    {showChecklistLink && (
                      <button
                        onClick={() => {
                          onClose();
                          void navigate(`/inventory/checklists/my?shift=${shift.id}`);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-700 transition-colors hover:bg-violet-500/20 dark:text-violet-400"
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" />
                        Complete Checklists
                      </button>
                    )}
                    {showReportBtn && (
                      <button
                        onClick={() => {
                          onClose();
                          void navigate(`/scheduling?tab=shift-reports&shift=${shift.id}`);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/20 dark:text-blue-400"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        File Shift Report
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Equipment Checks */}
              {equipmentCheckSummaries.length > 0 && (
                <div>
                  <button
                    onClick={() => setShowEquipmentChecks(!showEquipmentChecks)}
                    className="flex w-full items-center justify-between py-2 text-left"
                  >
                    <h3 className="text-theme-text-primary flex items-center gap-2 text-base font-semibold">
                      <ClipboardCheck className="h-4 w-4" /> Equipment Checks
                      {/* Inline status summary — always visible */}
                      {(() => {
                        const passed = equipmentCheckSummaries.filter(
                          (s) => isShiftCheckCompleted(s) && s.overallStatus === 'pass'
                        ).length;
                        const failed = equipmentCheckSummaries.filter(
                          (s) => isShiftCheckCompleted(s) && s.overallStatus !== 'pass'
                        ).length;
                        const inProgress = equipmentCheckSummaries.filter(
                          (s) => !isShiftCheckCompleted(s) && s.completedItems > 0
                        ).length;
                        const notStarted = equipmentCheckSummaries.filter(
                          (s) => !isShiftCheckCompleted(s) && s.completedItems === 0
                        ).length;
                        return (
                          <span className="ml-1 flex items-center gap-1.5">
                            {passed > 0 && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-green-100 px-1.5 py-0.5 text-[10px] font-medium text-green-800 dark:bg-green-900/30 dark:text-green-400">
                                {passed} pass
                              </span>
                            )}
                            {failed > 0 && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-800 dark:bg-red-900/30 dark:text-red-400">
                                {failed} fail
                              </span>
                            )}
                            {inProgress > 0 && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-yellow-100 px-1.5 py-0.5 text-[10px] font-medium text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400">
                                {inProgress} in progress
                              </span>
                            )}
                            {notStarted > 0 && (
                              <span className="bg-theme-surface-secondary text-theme-text-muted inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium">
                                {notStarted} pending
                              </span>
                            )}
                          </span>
                        );
                      })()}
                    </h3>
                    {showEquipmentChecks ? (
                      <ChevronUp className="text-theme-text-muted h-4 w-4" />
                    ) : (
                      <ChevronDown className="text-theme-text-muted h-4 w-4" />
                    )}
                  </button>
                  {showEquipmentChecks && (
                    <div className="mt-2 space-y-2">
                      {(['start_of_shift', 'end_of_shift'] as const).map((timing) => {
                        const checksForTiming = equipmentCheckSummaries.filter((s) => s.checkTiming === timing);
                        if (checksForTiming.length === 0) return null;
                        return (
                          <div key={timing}>
                            <p className="text-theme-text-muted mb-1 text-xs font-medium tracking-wide uppercase">
                              {timing === 'start_of_shift' ? 'Start of Shift' : 'End of Shift'}
                            </p>
                            {checksForTiming.map((summary) => (
                              <div
                                key={summary.templateId}
                                className="bg-theme-surface-hover/30 border-theme-surface-border mb-2 rounded-lg border p-3"
                              >
                                <div className="flex items-center justify-between">
                                  <p className="text-theme-text-primary text-sm font-medium">{summary.templateName}</p>
                                  {isShiftCheckCompleted(summary) ? (
                                    summary.overallStatus === 'pass' ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/30 dark:text-green-400">
                                        <Check className="h-3 w-3" /> Pass
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-400">
                                        <XCircle className="h-3 w-3" /> Fail ({summary.failedItems})
                                      </span>
                                    )
                                  ) : summary.completedItems > 0 ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400">
                                      In Progress {summary.completedItems}/{summary.totalItems}
                                    </span>
                                  ) : (
                                    <span className="bg-theme-surface-secondary text-theme-text-muted inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
                                      Not Started
                                    </span>
                                  )}
                                </div>
                                {summary.checkedByName && (
                                  <p className="text-theme-text-muted mt-1 text-xs">
                                    Checked by {summary.checkedByName}
                                    {summary.checkedAt ? ` at ${formatTime(summary.checkedAt, tz)}` : ''}
                                  </p>
                                )}
                                {!isShiftCheckCompleted(summary) && (
                                  <p className="mt-1.5 text-xs font-medium text-violet-600 dark:text-violet-400">
                                    {summary.completedItems > 0
                                      ? `Continue check \u2192 ${summary.totalItems - summary.completedItems} ${summary.totalItems - summary.completedItems === 1 ? 'item' : 'items'} remaining`
                                      : // Checklists live under Inventory, not on a tab of this panel; the
                                        // Complete Checklists button above is the way in.
                                        'Not started \u2014 use Complete Checklists above'}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </DialogPanel>
        </div>
      </DialogPortal>

      <PromptDialog
        // Remounted per override, so a reason typed for one decision is not
        // carried into the next when both are asked in a row.
        key={seatOverride?.kind ?? 'none'}
        isOpen={seatOverride !== null}
        onClose={() => setSeatOverride(null)}
        onSubmit={(reason) => {
          if (seatOverride) void handleAssign({ ...seatOverride.granted, [seatOverride.kind]: reason });
        }}
        title="Seat by officer override?"
        message={seatOverride?.message ?? ''}
        label="Reason"
        placeholder={
          seatOverride?.kind === 'clearance'
            ? 'e.g. Chief approved until the requirement is met'
            : 'e.g. Only rope-qualified member on tonight'
        }
        required
        multiline
        hint={
          seatOverride?.kind === 'clearance'
            ? 'Saved in the audit log only, not on the assignment.'
            : 'Saved on the assignment and in the audit log.'
        }
        confirmLabel="Assign anyway"
        cancelLabel="Keep the seat open"
        confirmVariant="warning"
        loading={pending.assigning}
      />

      {driverBlock && (
        <DriverBlockedDialog
          isOpen
          onClose={() => setDriverBlock(null)}
          userId={driverBlock.userId}
          userName={driverBlock.userName}
          apparatusId={shift.apparatus_id}
          apparatusUnitNumber={shift.apparatus_unit_number}
          shiftDate={shift.shift_date}
          blockedReason={driverBlock.reason}
        />
      )}
    </>
  );
};

export default ShiftDetailPanel;
