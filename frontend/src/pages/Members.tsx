import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router';
import {
  Users,
  UserPlus,
  Upload,
  Search,
  Filter,
  Edit,
  Trash2,
  Phone,
  Mail,
  AlertCircle,
  RefreshCw,
  Download,
  Printer,
  CreditCard,
  RotateCcw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { userService } from '../services/api';
import type { User } from '../types/user';
import { memberDirectoryService, type MemberDirectoryEntry } from '../services/memberDirectoryService';
import { getErrorMessage, getLoadFailureMessage } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { useRanks } from '../hooks/useRanks';
import { useRegisterPullToRefresh } from '../hooks/useRegisterPullToRefresh';
import { formatDate, formatNumber, getTodayLocalDate } from '../utils/dateFormatting';
import { formatHours } from '../utils/hoursFormatting';
import { useAuthStore } from '../stores/authStore';
import { DeleteMemberModal } from '../components/DeleteMemberModal';
import { ReactivateMemberModal } from '../components/ReactivateMemberModal';
import { Breadcrumbs, SkeletonPage, EmptyState, Pagination, Avatar } from '../components/ux';
import { CardSortControl } from '../components/ux/CardSortControl';
import type { CardSortOption } from '../components/ux/CardSortControl';
import { SortableHeader } from '../components/ux/SortableHeader';
import { sortItems } from '../utils/sortItems';
import type { SortDirection } from '../components/ux/SortableHeader';
import {
  DROPPED_STATUSES,
  MEMBER_CLASS_LABELS,
  MemberClass,
  UserStatus,
  isActiveAccount,
  isCurrentMember,
  userStatusLabel,
} from '../constants/enums';
import { canonicalMemberStatus, effectiveMemberClass, statusOptionsFor } from '../utils/membership';
import { useMembershipTierOptions } from '../hooks/useMembershipTierOptions';
import { buildCsv, downloadCsv } from '../utils/csv';
import { displayNameOf } from '../utils/memberName';
import { StatGrid } from '@/components/ux/StatGrid';
import { seatHoursService, type SeatHoursMember } from '../services/seatHoursService';
import { RosterSeatFilter } from './members/RosterSeatFilter';
import { SEAT_PERIOD_LABELS, SeatPeriod, seatPeriodDates } from './members/rosterSeatPeriod';
import { readRosterFilters, writeRosterFilters, type RosterFilters } from './members/rosterFilterMemory';
import { readRosterPlace } from './members/rosterPlaceMemory';
import { ROSTER_PATH, type RosterReturnState } from './members/rosterReturn';
import { useRosterPlace } from './members/useRosterPlace';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../constants/config';
import { positionLabel } from '../modules/scheduling/utils/positionLabels';

/**
 * A roster row. A coordinator's rows are full `GET /users` records; everybody
 * else's come from `GET /users/directory`, which leaves out what the directory
 * view does not show (USR-8), so those fields are optional here.
 */
type RosterMember = MemberDirectoryEntry & Partial<User>;

/** Status-filter value for every member still in the department (isCurrentMember). */
const CURRENT_MEMBERS_FILTER = 'current';
/** Status-filter value for dropped members, voluntary and involuntary alike. */
const DROPPED_MEMBERS_FILTER = 'dropped';

/**
 * The tiles above the roster. Total counts current members only (owner
 * decision, 2026-12-20), the same count as the dashboard's; Former is the
 * dropped and retired members a coordinator can still look up.
 */
interface RosterStats {
  total: number;
  active: number;
  inactive: number;
  onLeave: number;
  former: number;
}

/** Beside the account status, never instead of it: a member not cleared is still active. */
const NotClearedBadge: React.FC = () => (
  <span className="inline-block rounded-sm border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs font-semibold whitespace-nowrap text-amber-800 dark:text-amber-300">
    Not cleared<span className="sr-only"> to staff</span>
  </span>
);

const Members: React.FC = () => {
  const navigate = useNavigate();
  const tz = useTimezone();
  const { user: currentUser, checkPermission } = useAuthStore();
  // The directory itself is open to every member (members.view), but the
  // add/import/delete controls call members.manage-gated pages/endpoints.
  //
  // It also decides how much of the roster is administrative furniture rather
  // than a directory: usernames, hire dates, the row actions, bulk selection
  // and the CSV export exist for the membership coordinator's workflow and
  // mean nothing to a member looking someone up. A member without the grant
  // gets a directory; a coordinator gets the management table unchanged.
  const canManageMembers = checkPermission('members.manage');
  // Selecting members exists to print their badges or ID cards, which the
  // officer who issues ID credentials does too; exporting the selection stays
  // with members.manage.
  const canPrintBadges = canManageMembers || checkPermission('members.manage_id_cards');
  const { formatRank } = useRanks();
  // Adding and importing answer to users.create, not members.manage. Both
  // buttons navigate to tabs on MembersAdminHub, which gates them on the same
  // grant and silently falls back to Manage when the tab is not openable -- so
  // gating them here on members.manage sent a Captain, Vice President or
  // Assistant Secretary (who hold manage without create) to a screen that
  // quietly dropped what they clicked. users.create is what POST /users
  // actually enforces; members.create only reads like it (see MembersAdminHub).
  const canCreateMembers = checkPermission('users.create');
  // Another member's hours are an officer's to see (scheduling.report), so
  // only they get the Time in seat filter (owner decisions, 2026-11-26).
  const canSeeSeatHours = checkPermission('scheduling.report');
  // The filters this member chose earlier today, which the roster reopens on
  // (see rosterFilterMemory). Read once: what is chosen afterwards is written
  // back by the effect further down. Each value is still checked against what
  // this viewer is offered, since their grants may have changed since.
  const memberId = currentUser?.id;
  const [rememberedFilters] = useState(() => (memberId ? readRosterFilters(memberId, getTodayLocalDate(tz)) : null));
  // `?status=` seeds the status filter: the dashboard's Active members tile
  // links here with `?status=active`, and the Active choice below selects
  // the same accounts it counts (isActiveAccount, so probationary members
  // too). Only a value the select offers this viewer is taken.
  const [searchParams, setSearchParams] = useSearchParams();
  const offeredStatuses: readonly string[] = [
    ...(canManageMembers
      ? [CURRENT_MEMBERS_FILTER, DROPPED_MEMBERS_FILTER, UserStatus.RETIRED, UserStatus.ARCHIVED]
      : []),
    'all',
    UserStatus.ACTIVE,
    UserStatus.INACTIVE,
    UserStatus.LEAVE,
  ];
  const [linkedStatus] = useState(() => {
    const requested = searchParams.get('status');
    return requested && offeredStatuses.includes(requested) ? requested : null;
  });
  // A link opens on exactly the list it points at: the tile that sent the
  // viewer here counted every active member, so a class, membership-status or
  // seat filter remembered from earlier would hide some of the people it
  // counted. Sort order and page size still carry over; they hide nobody.
  const rememberedRowFilters = linkedStatus ? null : rememberedFilters;
  const [seatFilter, setSeatFilter] = useState<{ position: string; period: SeatPeriod }>(() =>
    rememberedRowFilters && canSeeSeatHours
      ? { position: rememberedRowFilters.seatPosition, period: rememberedRowFilters.seatPeriod }
      : { position: '', period: SeatPeriod.THIS_YEAR }
  );
  const [seatHours, setSeatHours] = useState<Map<string, SeatHoursMember> | null>(null);
  // The unfiltered roster is listed until the hours arrive, so a place in the
  // filtered one cannot be found again before then.
  const [seatHoursPending, setSeatHoursPending] = useState(canSeeSeatHours && seatFilter.position !== '');
  // The seat and period the loaded hours were read for. While a newer choice
  // is loading, seatHours still holds the older figures, so an export labels
  // them from here rather than from the picker.
  const [seatHoursFor, setSeatHoursFor] = useState(seatFilter);
  const [members, setMembers] = useState<RosterMember[]>([]);
  const [stats, setStats] = useState<RosterStats>({
    total: 0,
    active: 0,
    inactive: 0,
    onLeave: 0,
    former: 0,
  });
  const [searchQuery, setSearchQuery] = useState('');
  // A member's directory opens on Active (W15-4); the server sends it current
  // members only, so a dropped or retired member never reaches their browser.
  // A coordinator opens on the current members: dropped, retired and archived
  // members have left (owner decision, 2026-12-20), and the shift history
  // import files every former member it meets as archived, so an older
  // department's "All" is mostly people who left decades ago. They stay one
  // filter choice away, under Dropped, Retired, Archived or All Statuses.
  const defaultFilterStatus = canManageMembers ? CURRENT_MEMBERS_FILTER : UserStatus.ACTIVE;
  // A link wins over the status remembered from earlier today, since it was
  // followed to see that list.
  const [filterStatus, setFilterStatus] = useState<string>(() => {
    if (linkedStatus) return linkedStatus;
    const remembered = rememberedFilters?.status;
    return remembered && offeredStatuses.includes(remembered) ? remembered : defaultFilterStatus;
  });
  const changeFilterStatus = (value: string) => {
    setFilterStatus(value);
    // Changed on the page, the filter no longer answers to the link that
    // seeded it, and a reload must not bring the old one back.
    if (searchParams.has('status')) {
      const next = new URLSearchParams(searchParams);
      next.delete('status');
      setSearchParams(next, { replace: true });
    }
  };
  // Class and membership status are two more axes a coordinator slices the
  // roster by: "every administrative member", "every life member". 'all' on
  // each is the default; 'unset' on class finds the members whose class was
  // never recorded (a tier member backfilled before the class existed), so an
  // officer can set it from the edit page.
  const [filterClass, setFilterClass] = useState<string>(() => {
    const remembered = rememberedRowFilters?.memberClass;
    const known: readonly string[] = ['all', 'unset', ...Object.values(MemberClass)];
    return remembered && known.includes(remembered) ? remembered : 'all';
  });
  const [filterMemberStatus, setFilterMemberStatus] = useState<string>(
    () => rememberedRowFilters?.memberStatus ?? 'all'
  );
  // The department's tier names, which every member may read.
  const { tiers } = useMembershipTierOptions();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contactInfoEnabled, setContactInfoEnabled] = useState({
    enabled: false,
    show_email: false,
    show_phone: false,
    show_mobile: false,
  });
  // Contact details make the rows taller, so the place in the list is found
  // once it is known whether they show.
  const [contactInfoPending, setContactInfoPending] = useState(true);
  const [deleteModalMember, setDeleteModalMember] = useState<RosterMember | null>(null);
  const [reactivateModalMember, setReactivateModalMember] = useState<RosterMember | null>(null);

  // Bulk selection state (#33)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Sorting state (#30)
  const [sortField, setSortField] = useState<string | null>(() => rememberedFilters?.sortField ?? null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(() => rememberedFilters?.sortDirection ?? null);

  // Pagination state (#11)
  const [pageSize, setPageSize] = useState<number>(() => {
    const remembered = rememberedFilters?.pageSize;
    return remembered !== undefined && (PAGE_SIZE_OPTIONS as readonly number[]).includes(remembered)
      ? remembered
      : DEFAULT_PAGE_SIZE;
  });

  // Keep today's choices for the next visit. The day is the department's, so
  // they lapse at its midnight and the roster opens on its defaults again.
  // A view a link opened is the link's, not a choice: it is not saved until
  // the viewer changes something in it, so glancing at the dashboard's Active
  // members does not replace the Dropped list they were working through.
  const shownFilters: RosterFilters = {
    status: filterStatus,
    memberClass: filterClass,
    memberStatus: filterMemberStatus,
    seatPosition: seatFilter.position,
    seatPeriod: seatFilter.period,
    sortField,
    sortDirection,
    pageSize,
  };
  const shownFiltersKey = JSON.stringify(shownFilters);
  // The page and the part of it on screen, from when this list was last open
  // today. A list a link opened has its own, so opening a member from it and
  // coming back does not start it over.
  const [rememberedPlace] = useState(() =>
    memberId ? readRosterPlace(memberId, getTodayLocalDate(tz), shownFiltersKey) : null
  );
  const [requestedPage, setCurrentPage] = useState(() => rememberedPlace?.page ?? 1);
  const listRef = useRef<HTMLDivElement>(null);
  const linkViewKey = useRef<string | null>(linkedStatus ? shownFiltersKey : null);
  useEffect(() => {
    if (!memberId) return;
    if (linkViewKey.current !== null) {
      if (shownFiltersKey === linkViewKey.current) return;
      linkViewKey.current = null;
      // The view is the viewer's now, so the link's seed comes off this
      // history entry: Back from a profile must reopen what they narrowed it
      // to, which a `?status=` still in the URL would override.
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('status');
          return next;
        },
        { replace: true }
      );
    }
    writeRosterFilters(memberId, getTodayLocalDate(tz), JSON.parse(shownFiltersKey) as RosterFilters);
  }, [memberId, tz, shownFiltersKey, setSearchParams]);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // The directory is a different response, not a different rendering of
      // the same one: what a member without members.manage cannot see here is
      // not sent to their browser either (USR-8).
      const users: RosterMember[] = canManageMembers
        ? await userService.getUsers()
        : await memberDirectoryService.getDirectory();
      setMembers(users);

      // Calculate stats from real data
      const calculatedStats: RosterStats = {
        total: users.filter((u) => isCurrentMember(u.status)).length,
        active: users.filter((u) => isActiveAccount(u.status)).length,
        inactive: users.filter((u) => u.status === UserStatus.INACTIVE).length,
        onLeave: users.filter((u) => u.status === UserStatus.LEAVE).length,
        former: users.filter(
          (u) => u.status === UserStatus.RETIRED || (DROPPED_STATUSES as readonly string[]).includes(u.status)
        ).length,
      };
      setStats(calculatedStats);
    } catch (err: unknown) {
      setError(getLoadFailureMessage(err, 'the member list'));
    } finally {
      setLoading(false);
    }
  }, [canManageMembers]);

  useEffect(() => {
    void loadMembers();
    void checkContactInfoSettings();
  }, [loadMembers]);

  useRegisterPullToRefresh(loadMembers);

  const checkContactInfoSettings = async () => {
    try {
      const settings = await userService.checkContactInfoEnabled();
      setContactInfoEnabled(settings);
    } catch (_err) {
      // Error silently handled - contact info settings default to disabled
    } finally {
      setContactInfoPending(false);
    }
  };

  const handleDeleteMember = (member: RosterMember) => {
    setDeleteModalMember(member);
  };

  const handleSoftDelete = async (userId: string) => {
    try {
      setError(null);
      await userService.deleteUserWithMode(userId, false);
      setDeleteModalMember(null);
      await loadMembers();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to deactivate the member. Try again.'));
    }
  };

  const handleHardDelete = async (userId: string) => {
    try {
      setError(null);
      await userService.deleteUserWithMode(userId, true);
      setDeleteModalMember(null);
      await loadMembers();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to permanently delete the member. Try again.'));
    }
  };

  // Email is only matched where it is shown. With the department's work-email
  // visibility off every email here is null, so promising an email search
  // offered one that could never match (workflow review W10).
  const searchPlaceholder = members.some((m) => m.email)
    ? 'Search by name, membership number, or email...'
    : 'Search by name or membership number...';

  useEffect(() => {
    if (!canSeeSeatHours || !seatFilter.position) {
      setSeatHours(null);
      setSeatHoursPending(false);
      return;
    }
    let cancelled = false;
    const thisYear = Number(getTodayLocalDate(tz).slice(0, 4));
    seatHoursService
      .getSeatHours({ position: seatFilter.position, ...seatPeriodDates(seatFilter.period, thisYear) })
      .then((result) => {
        if (cancelled) return;
        setSeatHours(new Map(result.members.map((m) => [m.user_id, m])));
        setSeatHoursFor(seatFilter);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSeatHours(null);
        toast.error(getErrorMessage(err, 'Could not read time in that seat'));
      })
      .finally(() => {
        if (!cancelled) setSeatHoursPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canSeeSeatHours, seatFilter, tz]);

  const filteredMembers = useMemo(() => {
    let result = members.filter((member) => {
      // Both the name the member goes by and their legal first name match, so
      // "Terry" and "John" each find John "Terry" Heather.
      const displayName = displayNameOf(member).toLowerCase();
      const legalName = `${member.first_name || ''} ${member.last_name || ''}`.toLowerCase();
      const searchLower = searchQuery.toLowerCase();

      // Username is only searchable where it is also displayed: a member who
      // cannot see "@ladams" anywhere on the page cannot account for the row
      // that a search for "ladams" returns.
      const matchesSearch =
        displayName.includes(searchLower) ||
        legalName.includes(searchLower) ||
        (canManageMembers && !!member.username && member.username.toLowerCase().includes(searchLower)) ||
        (member.membership_number && member.membership_number.toLowerCase().includes(searchLower)) ||
        (member.email && member.email.toLowerCase().includes(searchLower));

      // "Active" is the account filter, and a probationary account is a
      // current one: the backend counts both the same way, and the dashboard
      // tile links here with ?status=active expecting the same roster.
      const matchesFilter =
        filterStatus === 'all' ||
        (filterStatus === CURRENT_MEMBERS_FILTER && isCurrentMember(member.status)) ||
        (filterStatus === DROPPED_MEMBERS_FILTER && (DROPPED_STATUSES as readonly string[]).includes(member.status)) ||
        (filterStatus === UserStatus.ACTIVE && isActiveAccount(member.status)) ||
        member.status === filterStatus;

      const memberClass = effectiveMemberClass(member.member_class, member.membership_type);
      const matchesClass =
        filterClass === 'all' || (filterClass === 'unset' ? memberClass === undefined : memberClass === filterClass);

      const memberStatus = canonicalMemberStatus(member.member_status) ?? canonicalMemberStatus(member.membership_type);
      const matchesMemberStatus = filterMemberStatus === 'all' || memberStatus === filterMemberStatus;

      // With a seat chosen, only members with credited time in it.
      const matchesSeat = seatHours === null || seatHours.has(member.id);

      return matchesSearch && matchesFilter && matchesClass && matchesMemberStatus && matchesSeat;
    });

    // Apply sorting (#30)
    result = sortItems(result, sortField, sortDirection, (item, field) => {
      switch (field) {
        case 'name':
          return displayNameOf(item);
        case 'status':
          return item.status;
        case 'hire_date':
          return item.hire_date || '';
        case 'membership_number':
          return item.membership_number || '';
        case 'seat_hours':
          return seatHours?.get(item.id)?.hours ?? 0;
        default:
          return (item as unknown as Record<string, unknown>)[field] as string;
      }
    });

    return result;
  }, [
    members,
    searchQuery,
    filterStatus,
    filterClass,
    filterMemberStatus,
    seatHours,
    sortField,
    sortDirection,
    canManageMembers,
  ]);

  const memberStatusOptions = useMemo(
    () => statusOptionsFor(tiers, members.map((m) => m.member_status ?? m.membership_type ?? '').filter(Boolean)),
    [tiers, members]
  );
  // A remembered status can name a tier the department has since removed. The
  // picker has no option for it, so it would show "All" over an empty list.
  useEffect(() => {
    if (loading || filterMemberStatus === 'all') return;
    if (!memberStatusOptions.some((option) => option.value === filterMemberStatus)) setFilterMemberStatus('all');
  }, [loading, filterMemberStatus, memberStatusOptions]);
  const anyClassUnset = useMemo(
    () => members.some((m) => effectiveMemberClass(m.member_class, m.membership_type) === undefined),
    [members]
  );

  // Paginated subset (#11)
  // A column of dashes tells a member nothing when the department has not
  // numbered anyone yet. Officers keep it: they are the ones who fill it in.
  const showMemberNumber = canManageMembers || members.some((m) => m.membership_number);

  // Removing the last member of the last page leaves the page asked for past
  // the end, which would read as an empty roster.
  const currentPage = Math.min(requestedPage, Math.max(1, Math.ceil(filteredMembers.length / pageSize)));
  const paginatedMembers = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredMembers.slice(start, start + pageSize);
  }, [filteredMembers, currentPage, pageSize]);

  // The empty card's default copy and both its actions are invitations to add
  // or import a member, so a member looking at a genuinely empty directory gets
  // a blank panel rather than a prompt to do something they cannot. An empty
  // result that follows from a search or a status filter is still reported to
  // everyone — that is feedback on what they asked for.
  const listIsNarrowed =
    searchQuery !== '' ||
    filterStatus !== defaultFilterStatus ||
    filterClass !== 'all' ||
    filterMemberStatus !== 'all' ||
    seatHours !== null;
  const showEmptyState = canManageMembers || listIsNarrowed;

  // Reset to page 1 when the viewer changes what is listed. Compared with what
  // the page was chosen for, not run on mount or when the seat hours arrive:
  // either would send a returning viewer from the page they left to the first.
  const listKey = JSON.stringify([shownFiltersKey, searchQuery]);
  const pagedListKey = useRef(listKey);
  useEffect(() => {
    if (pagedListKey.current === listKey) return;
    pagedListKey.current = listKey;
    setCurrentPage(1);
  }, [listKey]);

  useRosterPlace({
    userId: memberId,
    tz,
    view: shownFiltersKey,
    page: currentPage,
    initial: rememberedPlace,
    ready: !loading && !contactInfoPending && !seatHoursPending,
    keep: searchQuery === '',
    listRef,
  });

  // A new page is read from its top. Pressing Next under a long list used to
  // leave the viewer at the foot of the next page. Focus moves with the view,
  // so a keyboard user carries on from the rows and not from below them.
  const changePage = (page: number) => {
    setCurrentPage(page);
    const list = listRef.current;
    if (!list || list.getBoundingClientRect().top >= 0) return;
    list.scrollIntoView({ block: 'start', behavior: 'instant' });
    list.focus({ preventScroll: true });
  };
  const changePageSize = (size: number) => {
    setPageSize(size);
    changePage(1);
  };

  // The roster's sortable columns, offered in card mode where the headers are
  // hidden. Conditional exactly as the headers are, so a column that is not
  // shown cannot be sorted by.
  const rosterSortOptions: CardSortOption[] = [
    { field: 'name', label: 'Member' },
    ...(showMemberNumber ? [{ field: 'membership_number', label: 'Member #' }] : []),
    { field: 'status', label: 'Status' },
    ...(canManageMembers ? [{ field: 'hire_date', label: 'Hire Date' }] : []),
    ...(seatHours ? [{ field: 'seat_hours', label: 'Hours in seat' }] : []),
  ];

  /** "12 hrs · 3 shifts" for a member's time in the chosen seat. */
  const seatSummary = (memberId: string) => {
    const row = seatHours?.get(memberId);
    if (!row) return '';
    return `${formatHours(row.hours)} hrs · ${formatNumber(row.shifts)} ${row.shifts === 1 ? 'shift' : 'shifts'}`;
  };

  const handleSort = (field: string, direction: SortDirection) => {
    setSortField(direction ? field : null);
    setSortDirection(direction);
  };

  // #33: Bulk selection helpers
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const pageSelected = paginatedMembers.every((m) => prev.has(m.id));
      for (const m of paginatedMembers) {
        if (pageSelected) next.delete(m.id);
        else next.add(m.id);
      }
      return next;
    });
  }, [paginatedMembers]);

  // What the bulk actions act on: a member selected and then filtered out of
  // the list is not counted, printed or exported while the officer cannot see
  // them, and comes back with the filter.
  const selectedMembers = useMemo(
    () => filteredMembers.filter((m) => selectedIds.has(m.id)),
    [filteredMembers, selectedIds]
  );
  const selectedIdList = selectedMembers.map((m) => m.id).join(',');

  // #48: CSV export for members (also used for bulk export of selected)
  const handleExportCSV = useCallback(() => {
    const exportSet = selectedMembers.length > 0 ? selectedMembers : filteredMembers;
    const headers = ['First Name', 'Last Name', 'Username', 'Email', 'Status', 'Membership #', 'Hire Date'];
    // With Time in seat on, the export carries what the roster shows beside
    // each name, so the file answers the question the filter was set for.
    const seat = seatHours ? positionLabel(seatHoursFor.position) : '';
    const period = SEAT_PERIOD_LABELS[seatHoursFor.period];
    if (seatHours) headers.push('Seat', 'Period', 'Hours in Seat', 'Shifts in Seat', 'Calls in Seat');
    const rows = exportSet.map((m) => {
      const row: (string | number)[] = [
        m.first_name || '',
        m.last_name || '',
        m.username || '',
        m.email || '',
        userStatusLabel(m.status),
        m.membership_number || '',
        m.hire_date ? formatDate(m.hire_date, tz) : '',
      ];
      if (seatHours) {
        const time = seatHours.get(m.id);
        row.push(seat, period, Math.round((time?.hours ?? 0) * 100) / 100, time?.shifts ?? 0, time?.calls ?? 0);
      }
      return row;
    });
    downloadCsv(buildCsv([headers, ...rows]), `members-${getTodayLocalDate(tz)}.csv`);
  }, [filteredMembers, selectedMembers, tz, seatHours, seatHoursFor]);

  // Only a list a link opened needs its address carried to the profile: every
  // other one is what plain `/members` reopens.
  const linkedSearch = searchParams.has('status') ? searchParams.toString() : '';
  const profileState = useMemo<RosterReturnState | undefined>(
    () => (linkedSearch ? { roster: `${ROSTER_PATH}?${linkedSearch}` } : undefined),
    [linkedSearch]
  );
  const openMemberProfile = useCallback(
    (memberId: string) => {
      const path = `/members/${memberId}`;
      void (profileState ? navigate(path, { state: profileState }) : navigate(path));
    },
    [navigate, profileState]
  );

  /**
   * Row-level click-to-open. The member's name is a real link inside the row,
   * so keyboard and assistive-technology users have a focusable target without
   * 25 extra tab stops; this only widens the mouse target to the rest of the
   * row. Clicks that land on the name link, the selection checkbox or an
   * action button are theirs to handle, not the row's.
   */
  const handleRowClick = useCallback(
    (event: React.MouseEvent<HTMLElement>, memberId: string) => {
      if ((event.target as HTMLElement).closest('a, button, input, label')) return;
      openMemberProfile(memberId);
    },
    [openMemberProfile]
  );

  const getStatusColor = (status: string) => {
    switch (status) {
      case UserStatus.ACTIVE:
      case UserStatus.PROBATIONARY:
        return 'bg-green-500/10 text-green-800 dark:text-green-400 border-green-500/30';
      case UserStatus.INACTIVE:
        return 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border';
      case UserStatus.LEAVE:
        return 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400 border-yellow-500/30';
      case UserStatus.RETIRED:
        return 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30';
      default:
        return 'bg-theme-surface-secondary text-theme-text-muted border-theme-surface-border';
    }
  };

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <Breadcrumbs />

        {/* Page Header */}
        <div className="mb-6 flex items-center justify-between sm:mb-8">
          <div className="flex items-center space-x-3">
            <div className="rounded-lg bg-blue-600 p-2">
              <Users className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-theme-text-primary text-xl font-bold sm:text-2xl">Members</h1>
              <p className="text-theme-text-muted hidden text-sm sm:block">
                {canManageMembers ? 'Manage department members and records' : 'Find and contact department members'}
              </p>
            </div>
          </div>
          {canManageMembers && filteredMembers.length > 0 && (
            <button
              onClick={handleExportCSV}
              className="btn-secondary btn-auto inline-flex items-center gap-2"
              title="Export to CSV"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Export</span>
            </button>
          )}
        </div>
        {/* Error Banner */}
        {error && (
          <div className="mb-6 flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <AlertCircle className="h-5 w-5 shrink-0 text-red-700 dark:text-red-400" />
            <p className="flex-1 text-sm text-red-700 dark:text-red-300">{error}</p>
            <button
              onClick={() => {
                void loadMembers();
              }}
              className="flex items-center gap-1 text-sm text-red-700 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          </div>
        )}

        {/* Stats Cards */}
        <StatGrid columns={canManageMembers ? 5 : 4} className="mb-6 sm:mb-8">
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Total Members</p>
            <p className="text-theme-text-primary mt-1 text-2xl font-bold">{stats.total}</p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Active</p>
            <p className="mt-1 text-2xl font-bold text-green-700 dark:text-green-400">{stats.active}</p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Inactive</p>
            <p className="text-theme-text-muted mt-1 text-2xl font-bold">{stats.inactive}</p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">On Leave</p>
            <p className="mt-1 text-2xl font-bold text-yellow-700 dark:text-yellow-400">{stats.onLeave}</p>
          </div>
          {/* Only a coordinator's roster holds former members to count. */}
          {canManageMembers && (
            <div className="card p-4">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Former</p>
              <p className="text-theme-text-muted mt-1 text-2xl font-bold">{stats.former}</p>
            </div>
          )}
        </StatGrid>

        {/* Actions Bar */}
        <div className="card mb-6 p-4">
          <div className="flex flex-col items-center justify-between gap-4 md:flex-row md:flex-wrap">
            {/* Search */}
            <div className="relative w-full flex-1 md:max-w-md md:min-w-[16rem]">
              <Search className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 transform" />
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                type="text"
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input placeholder-theme-text-muted pr-4 pl-10"
              />
            </div>

            {/* Filter */}
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center md:w-auto">
              <Filter className="text-theme-text-muted hidden h-5 w-5 shrink-0 sm:block" aria-hidden="true" />
              <select
                aria-label="Filter by status"
                value={filterStatus}
                onChange={(e) => changeFilterStatus(e.target.value)}
                className="form-input sm:w-auto"
              >
                {canManageMembers && <option value={CURRENT_MEMBERS_FILTER}>All Current</option>}
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="leave">On Leave</option>
                {canManageMembers && <option value={DROPPED_MEMBERS_FILTER}>Dropped</option>}
                {canManageMembers && <option value={UserStatus.RETIRED}>Retired</option>}
                {canManageMembers && <option value={UserStatus.ARCHIVED}>Archived</option>}
              </select>
              <select
                aria-label="Filter by member class"
                value={filterClass}
                onChange={(e) => setFilterClass(e.target.value)}
                className="form-input sm:w-auto"
              >
                <option value="all">All Classes</option>
                {(Object.values(MemberClass) as MemberClass[]).map((value) => (
                  <option key={value} value={value}>
                    {MEMBER_CLASS_LABELS[value]}
                  </option>
                ))}
                {anyClassUnset && <option value="unset">Class not set</option>}
              </select>
              <select
                aria-label="Filter by membership status"
                value={filterMemberStatus}
                onChange={(e) => setFilterMemberStatus(e.target.value)}
                className="form-input col-span-2 sm:w-auto"
              >
                <option value="all">All Membership Statuses</option>
                {memberStatusOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {canSeeSeatHours && <RosterSeatFilter {...seatFilter} onChange={setSeatFilter} />}

            {/* Action Buttons */}
            {canCreateMembers && (
              <div className="flex w-full items-center space-x-2 sm:space-x-3 md:w-auto">
                <button
                  onClick={() => void navigate('/members/import')}
                  className="btn-secondary flex flex-1 items-center justify-center space-x-2 px-3 sm:px-4 md:flex-none"
                >
                  <Upload className="h-4 w-4" />
                  <span className="hidden sm:inline">Import CSV</span>
                  <span className="sm:hidden">Import</span>
                </button>
                <button
                  onClick={() => void navigate('/members/add')}
                  className="btn-info flex flex-1 items-center justify-center space-x-2 px-3 sm:px-4 md:flex-none"
                >
                  <UserPlus className="h-4 w-4" />
                  <span className="hidden sm:inline">Add Member</span>
                  <span className="sm:hidden">Add</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Contact Info Privacy Notice */}
        {contactInfoEnabled.enabled && (
          <div className="mb-6 rounded-lg border border-blue-500/30 bg-blue-500/10 p-4">
            <p className="text-sm text-blue-700 dark:text-blue-300">
              <strong>Privacy Notice:</strong> Use this contact information for department business only. Do not use it
              commercially or share it outside the department.
            </p>
          </div>
        )}

        {/* Members Table */}
        {loading ? (
          <SkeletonPage rows={8} showStats={false} />
        ) : filteredMembers.length === 0 ? (
          showEmptyState && (
            <div className="card p-6">
              <EmptyState
                compact
                icon={Users}
                title="No Members Found"
                description={
                  listIsNarrowed
                    ? 'Try adjusting your search or filters'
                    : // An instruction to add or import, so only for someone who
                      // can do either.
                      canCreateMembers
                      ? 'Add your first member, or import members from a CSV file.'
                      : undefined
                }
                actions={
                  canCreateMembers && !listIsNarrowed
                    ? [
                        {
                          label: 'Import CSV',
                          onClick: () => void navigate('/members/import'),
                          icon: Upload,
                          variant: 'secondary',
                        },
                        { label: 'Add Member', onClick: () => void navigate('/members/add'), icon: UserPlus },
                      ]
                    : undefined
                }
              />
            </div>
          )
        ) : (
          <div
            ref={listRef}
            tabIndex={-1}
            role="group"
            aria-label="Member list"
            className="scroll-mt-16 focus:outline-none md:scroll-mt-2"
          >
            {/* The controls are repeated above the list, so changing page does
                not mean scrolling past every row first. */}
            {filteredMembers.length > PAGE_SIZE_OPTIONS[0] && (
              <Pagination
                currentPage={currentPage}
                totalItems={filteredMembers.length}
                pageSize={pageSize}
                onPageChange={changePage}
                onPageSizeChange={changePageSize}
                label="Pagination, above the list"
                className="mb-2"
              />
            )}
            {/* Mobile card view */}
            {/* No tier: the phone list shows below 768px, which is exactly
                where an untiered control shows. */}
            <CardSortControl
              options={rosterSortOptions}
              currentSort={sortField}
              currentDirection={sortDirection}
              onSort={handleSort}
            />
            <div className="space-y-3 md:hidden" role="list" aria-label="Members">
              {paginatedMembers.map((member) => (
                <div
                  key={member.id}
                  role="listitem"
                  data-roster-row
                  className="card cursor-pointer p-4 transition-colors"
                  onClick={(e) => handleRowClick(e, member.id)}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex min-w-0 flex-1 items-center">
                      <Avatar
                        firstName={member.first_name}
                        preferredName={member.preferred_name}
                        lastName={member.last_name}
                        photoUrl={member.photo_url}
                        size="md"
                      />
                      <div className="ml-3 min-w-0">
                        <Link
                          to={`/members/${member.id}`}
                          state={profileState}
                          className="text-theme-text-primary hover:text-theme-text-primary block truncate font-medium hover:underline max-md:py-2.5"
                        >
                          {displayNameOf(member)}
                        </Link>
                        {canManageMembers && <div className="text-theme-text-muted text-sm">@{member.username}</div>}
                        {member.rank && (
                          <div className="text-theme-text-secondary text-sm">{formatRank(member.rank)}</div>
                        )}
                        {seatHours && <div className="text-theme-text-secondary text-sm">{seatSummary(member.id)}</div>}
                      </div>
                    </div>
                    <div className="ml-2 flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={`rounded-sm border px-2 py-1 text-xs font-semibold uppercase ${getStatusColor(member.status)}`}
                      >
                        {userStatusLabel(member.status)}
                      </span>
                      {member.cleared_to_staff === false && <NotClearedBadge />}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-sm">
                    {/* min-w-0: a flex item will not shrink below its longest
                        unbreakable word, so without it an email address keeps
                        its full width and pushes the action buttons out of the
                        card, widening the whole page on a phone. */}
                    <div className="text-theme-text-muted min-w-0 space-y-1">
                      {member.membership_number && <div className="font-mono text-xs">#{member.membership_number}</div>}
                      {contactInfoEnabled.enabled && contactInfoEnabled.show_phone && member.phone && (
                        <div className="flex items-center gap-1">
                          <Phone className="h-3 w-3" />
                          {member.phone}
                        </div>
                      )}
                      {contactInfoEnabled.enabled &&
                        contactInfoEnabled.show_mobile &&
                        member.mobile &&
                        !(contactInfoEnabled.show_phone && member.phone) && (
                          <div className="flex items-center gap-1">
                            <Phone className="h-3 w-3" />
                            {member.mobile}
                          </div>
                        )}
                      {contactInfoEnabled.enabled && contactInfoEnabled.show_email && member.email && (
                        <div className="flex items-center gap-1 break-all">
                          <Mail className="h-3 w-3 shrink-0" />
                          {member.email}
                        </div>
                      )}
                    </div>
                    {canManageMembers && (
                      <div className="flex shrink-0 items-center space-x-1">
                        <button
                          onClick={() => openMemberProfile(member.id)}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-sm p-2 text-blue-700 transition-colors hover:bg-blue-500/10 dark:text-blue-400"
                          title="View/Edit Profile"
                          aria-label={`View or edit ${displayNameOf(member)}`}
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                        {member.status === UserStatus.ARCHIVED && (
                          <button
                            onClick={() => setReactivateModalMember(member)}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-sm p-2 text-green-700 transition-colors hover:bg-green-500/10 dark:text-green-400"
                            title="Reactivate"
                            aria-label={`Reactivate ${displayNameOf(member)}`}
                          >
                            <RotateCcw className="h-4 w-4" />
                          </button>
                        )}
                        {currentUser?.id !== member.id && (
                          <button
                            onClick={() => handleDeleteMember(member)}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-sm p-2 text-red-700 transition-colors hover:bg-red-500/10 dark:text-red-400"
                            title={`Remove ${displayNameOf(member)}`}
                            aria-label={`Remove ${displayNameOf(member)}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Bulk action bar (#33) */}
            {canPrintBadges && selectedMembers.length > 0 && (
              <div className="mb-3 hidden items-center gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-2 md:flex">
                <span className="text-sm font-medium text-blue-700 dark:text-blue-300">
                  {selectedMembers.length} selected
                </span>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    onClick={() => void navigate(`/members/print-labels?ids=${selectedIdList}`)}
                    className="inline-flex items-center gap-1 rounded-sm bg-emerald-700 px-3 py-1.5 text-xs text-white transition-colors hover:bg-emerald-800"
                  >
                    <Printer className="h-3 w-3" />
                    Print Badges
                  </button>
                  <button
                    onClick={() => void navigate(`/members/print-id-cards?ids=${selectedIdList}`)}
                    className="inline-flex items-center gap-1 rounded-sm bg-emerald-700 px-3 py-1.5 text-xs text-white transition-colors hover:bg-emerald-800"
                  >
                    <CreditCard className="h-3 w-3" />
                    Print ID Cards
                  </button>
                  {canManageMembers && (
                    <button
                      onClick={handleExportCSV}
                      className="inline-flex items-center gap-1 rounded-sm bg-red-800 px-3 py-1.5 text-xs text-white transition-colors hover:bg-red-900"
                    >
                      <Download className="h-3 w-3" />
                      Export Selected
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedIds(new Set())}
                    className="text-theme-text-muted hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                  >
                    Clear Selection
                  </button>
                </div>
              </div>
            )}

            {/* Desktop table view */}
            <div className="card hidden overflow-hidden md:block">
              <div className="rwd-table-container overflow-x-auto">
                <CardSortControl
                  options={rosterSortOptions}
                  currentSort={sortField}
                  currentDirection={sortDirection}
                  onSort={handleSort}
                  tier="xwide"
                  className="px-4 pt-3"
                />
                <table className="rwd-table rwd-table-xwide w-full">
                  <thead className="bg-theme-input-bg border-theme-surface-border border-b">
                    <tr>
                      {canPrintBadges && (
                        <th scope="col" className="w-10 py-3 pr-1 pl-4">
                          <input
                            type="checkbox"
                            checked={
                              paginatedMembers.length > 0 && paginatedMembers.every((m) => selectedIds.has(m.id))
                            }
                            onChange={toggleSelectAll}
                            className="border-theme-input-border focus:ring-theme-focus-ring rounded-sm text-blue-600"
                            aria-label="Select all members on this page"
                          />
                        </th>
                      )}
                      <th scope="col" className="px-6 py-3 text-left">
                        <SortableHeader
                          label="Member"
                          field="name"
                          currentSort={sortField}
                          currentDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-secondary px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Rank
                      </th>
                      {showMemberNumber && (
                        <th scope="col" className="px-6 py-3 text-left">
                          <SortableHeader
                            label="Member #"
                            field="membership_number"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                      )}
                      {contactInfoEnabled.enabled && (
                        <th
                          scope="col"
                          className="text-theme-text-secondary px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                        >
                          Contact
                        </th>
                      )}
                      <th scope="col" className="px-6 py-3 text-left">
                        <SortableHeader
                          label="Status"
                          field="status"
                          currentSort={sortField}
                          currentDirection={sortDirection}
                          onSort={handleSort}
                        />
                      </th>
                      {seatHours && (
                        <th scope="col" className="px-6 py-3 text-left">
                          <SortableHeader
                            label="Hours in seat"
                            field="seat_hours"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                      )}
                      {canManageMembers && (
                        <th scope="col" className="px-6 py-3 text-left">
                          <SortableHeader
                            label="Hire Date"
                            field="hire_date"
                            currentSort={sortField}
                            currentDirection={sortDirection}
                            onSort={handleSort}
                          />
                        </th>
                      )}
                      {canManageMembers && (
                        <th
                          scope="col"
                          className="text-theme-text-secondary px-6 py-3 text-right text-xs font-medium tracking-wider uppercase"
                        >
                          Actions
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {paginatedMembers.map((member) => (
                      <tr
                        key={member.id}
                        data-roster-row
                        onClick={(e) => handleRowClick(e, member.id)}
                        className={`hover:bg-theme-surface-secondary cursor-pointer transition-colors ${selectedIds.has(member.id) ? 'bg-blue-500/5' : ''}`}
                      >
                        {canPrintBadges && (
                          <td data-label="Select" className="rwd-table-corner py-4 pr-1 pl-4">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(member.id)}
                              onChange={() => toggleSelect(member.id)}
                              className="border-theme-input-border focus:ring-theme-focus-ring rounded-sm text-blue-600"
                              aria-label={`Select ${displayNameOf(member)}`}
                            />
                          </td>
                        )}
                        <td data-label="Member" className="rwd-table-lead px-6 py-4">
                          <div className="flex items-center">
                            <Avatar
                              firstName={member.first_name}
                              preferredName={member.preferred_name}
                              lastName={member.last_name}
                              photoUrl={member.photo_url}
                              size="md"
                            />
                            <div className="ml-3">
                              <Link
                                to={`/members/${member.id}`}
                                state={profileState}
                                className="text-theme-text-primary hover:text-theme-text-primary font-medium hover:underline"
                              >
                                {displayNameOf(member)}
                              </Link>
                              {canManageMembers && (
                                <div className="text-theme-text-muted text-sm break-all">@{member.username}</div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td data-label="Rank" className="text-theme-text-secondary px-6 py-4 text-sm whitespace-nowrap">
                          {member.rank ? formatRank(member.rank) : <span className="text-theme-text-muted">-</span>}
                        </td>
                        {showMemberNumber && (
                          <td data-label="Member #" className="px-6 py-4 whitespace-nowrap">
                            {member.membership_number && (
                              <div className="text-theme-text-primary font-mono text-sm">
                                {member.membership_number}
                              </div>
                            )}
                            {!member.membership_number && <div className="text-theme-text-muted">-</div>}
                          </td>
                        )}
                        {contactInfoEnabled.enabled && (
                          <td data-label="Contact" className="px-6 py-4">
                            <div className="text-sm">
                              {contactInfoEnabled.show_phone && member.phone && (
                                <div className="text-theme-text-secondary mb-1 flex items-center">
                                  <Phone className="mr-1 h-3 w-3" />
                                  {member.phone}
                                </div>
                              )}
                              {contactInfoEnabled.show_mobile &&
                                member.mobile &&
                                !(contactInfoEnabled.show_phone && member.phone) && (
                                  <div className="text-theme-text-secondary mb-1 flex items-center">
                                    <Phone className="mr-1 h-3 w-3" />
                                    {member.mobile}
                                  </div>
                                )}
                              {contactInfoEnabled.show_email && member.email && (
                                <div className="text-theme-text-muted flex items-center text-xs break-all">
                                  <Mail className="mr-1 h-3 w-3 shrink-0" />
                                  {member.email}
                                </div>
                              )}
                              {!(contactInfoEnabled.show_phone && member.phone) &&
                                !(contactInfoEnabled.show_mobile && member.mobile) &&
                                !(contactInfoEnabled.show_email && member.email) && (
                                  <span className="text-theme-text-muted">-</span>
                                )}
                            </div>
                          </td>
                        )}
                        <td data-label="Status" className="px-6 py-4 whitespace-nowrap">
                          <span
                            className={`rounded border px-2 py-1 text-xs font-semibold uppercase ${getStatusColor(
                              member.status
                            )}`}
                          >
                            {userStatusLabel(member.status)}
                          </span>
                          {member.cleared_to_staff === false && (
                            <div className="mt-1.5">
                              <NotClearedBadge />
                            </div>
                          )}
                        </td>
                        {seatHours && (
                          <td data-label="Hours in seat" className="text-theme-text-secondary px-6 py-4 text-sm">
                            {seatSummary(member.id)}
                          </td>
                        )}
                        {canManageMembers && (
                          <td data-label="Hire Date" className="px-6 py-4 whitespace-nowrap">
                            <div className="text-theme-text-secondary text-sm">
                              {member.hire_date ? formatDate(member.hire_date, tz) : '-'}
                            </div>
                          </td>
                        )}
                        {canManageMembers && (
                          <td data-label="Actions" className="px-6 py-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end space-x-2">
                              <button
                                onClick={() => openMemberProfile(member.id)}
                                className="rounded-sm p-2 text-blue-700 transition-colors hover:bg-blue-500/10 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                                title="View/Edit Profile"
                                aria-label={`View or edit ${displayNameOf(member)}`}
                              >
                                <Edit className="h-4 w-4" />
                              </button>
                              {member.status === UserStatus.ARCHIVED && (
                                <button
                                  onClick={() => setReactivateModalMember(member)}
                                  className="rounded-sm p-2 text-green-700 transition-colors hover:bg-green-500/10 hover:text-green-700 dark:text-green-400 dark:hover:text-green-300"
                                  title="Reactivate"
                                  aria-label={`Reactivate ${displayNameOf(member)}`}
                                >
                                  <RotateCcw className="h-4 w-4" />
                                </button>
                              )}
                              {currentUser?.id !== member.id && (
                                <button
                                  onClick={() => handleDeleteMember(member)}
                                  className="rounded-sm p-2 text-red-700 transition-colors hover:bg-red-500/10 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                                  title={`Remove ${displayNameOf(member)}`}
                                  aria-label={`Remove ${displayNameOf(member)}`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {/* Pagination (#11) */}
            <Pagination
              currentPage={currentPage}
              totalItems={filteredMembers.length}
              pageSize={pageSize}
              onPageChange={changePage}
              onPageSizeChange={changePageSize}
              className="mt-4"
            />
          </div>
        )}
      </div>

      {canManageMembers && deleteModalMember && (
        <DeleteMemberModal
          isOpen={!!deleteModalMember}
          onClose={() => setDeleteModalMember(null)}
          member={
            deleteModalMember
              ? {
                  id: deleteModalMember.id,
                  display_name: displayNameOf(deleteModalMember),
                  username: deleteModalMember.username ?? '',
                  status: deleteModalMember.status,
                }
              : null
          }
          onSoftDelete={handleSoftDelete}
          onHardDelete={handleHardDelete}
        />
      )}

      {canManageMembers && (
        <ReactivateMemberModal
          isOpen={!!reactivateModalMember}
          onClose={() => setReactivateModalMember(null)}
          member={
            reactivateModalMember
              ? {
                  id: reactivateModalMember.id,
                  name: displayNameOf(reactivateModalMember) || reactivateModalMember.username || '',
                }
              : null
          }
          onReactivated={loadMembers}
        />
      )}
    </div>
  );
};

export default Members;
