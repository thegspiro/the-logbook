/**
 * The shared rank editor's API behaviour.
 *
 * The interesting half is `allowCodeEdit`. A rank code is the runtime key the
 * backend resolves default permissions against, so the setup wizard does not
 * let a department change one: it is describing a ladder it already uses, and
 * a rank that quietly stops conferring permissions on day one is precisely the
 * accident setup should not be able to cause. These assert that the code is
 * left out of an update entirely rather than sent unchanged — the backend
 * enforces a grant ceiling on any code it is handed, and a rename cascades to
 * every member holding the old one, so "sends it but it happens to match" is a
 * different thing from "does not send it".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const getRankLadder = vi.fn();
const createRank = vi.fn();
const updateRank = vi.fn();
const deleteRank = vi.fn();
const reorderRanks = vi.fn();
const validateRanks = vi.fn();

vi.mock('../services/api', () => ({
  ranksService: {
    getRanks: vi.fn(),
    getRankLadder: (...args: unknown[]) => getRankLadder(...args) as unknown,
    createRank: (...args: unknown[]) => createRank(...args) as unknown,
    updateRank: (...args: unknown[]) => updateRank(...args) as unknown,
    deleteRank: (...args: unknown[]) => deleteRank(...args) as unknown,
    reorderRanks: (...args: unknown[]) => reorderRanks(...args) as unknown,
    validateRanks: (...args: unknown[]) => validateRanks(...args) as unknown,
  },
}));

vi.mock('./useRanks', () => ({ invalidateRanksCache: vi.fn() }));

// The department's own seats arrive behind an async settings load, so the hook
// has to read them again once it lands. These mocks let a test hold that load
// open and assert what the picker offered in the meantime.
const ensureShiftSettingsLoaded = vi.fn();
const rankEligibleSeatOptions = vi.fn();
vi.mock('../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: (...args: unknown[]) => ensureShiftSettingsLoaded(...args) as unknown,
}));
vi.mock('../modules/scheduling/utils/positionLabels', () => ({
  rankEligibleSeatOptions: (...args: unknown[]) => rankEligibleSeatOptions(...args) as unknown,
}));

const BUILTIN_SEATS = [{ value: 'officer', label: 'Officer' }];
const WITH_CUSTOM_SEAT = [...BUILTIN_SEATS, { value: 'rescue_tech', label: 'Rescue Technician' }];

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  },
}));

import { useRankEditor } from './useRankEditor';
import { invalidateRanksCache } from './useRanks';

const rank = (over: Partial<Record<string, unknown>> = {}) => ({
  id: 'rank-1',
  organization_id: 'org-1',
  rank_code: 'captain',
  display_name: 'Captain',
  description: null,
  sort_order: 0,
  is_active: true,
  eligible_positions: ['officer'],
  default_permission_count: 12,
  is_built_in: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...over,
});

/** Each block installs the defaults it depends on; see CLAUDE.md pitfall 28. */
const installDefaults = () => {
  getRankLadder.mockReset();
  createRank.mockReset();
  updateRank.mockReset();
  deleteRank.mockReset();
  reorderRanks.mockReset();
  validateRanks.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  getRankLadder.mockResolvedValue([rank()]);
  createRank.mockResolvedValue(rank({ id: 'rank-2' }));
  updateRank.mockResolvedValue(rank());
  deleteRank.mockResolvedValue(undefined);
  reorderRanks.mockResolvedValue([rank()]);
  validateRanks.mockResolvedValue({ issues: [] });
  ensureShiftSettingsLoaded.mockReset();
  rankEligibleSeatOptions.mockReset();
  ensureShiftSettingsLoaded.mockResolvedValue(undefined);
  rankEligibleSeatOptions.mockReturnValue(BUILTIN_SEATS);
};

describe('useRankEditor with code editing allowed', () => {
  beforeEach(installDefaults);

  it('sends the typed code when adding a rank', async () => {
    const { result } = renderHook(() => useRankEditor({ allowCodeEdit: true }));

    act(() => {
      result.current.setRankForm({ rank_code: 'Battalion Chief', display_name: 'Battalion Chief' });
    });
    await act(async () => {
      await result.current.handleAddRank();
    });

    expect(createRank).toHaveBeenCalledWith({
      rank_code: 'battalion_chief',
      display_name: 'Battalion Chief',
      sort_order: 0,
    });
  });

  it('sends the code on an update', async () => {
    const { result } = renderHook(() => useRankEditor({ allowCodeEdit: true }));

    act(() => {
      result.current.setEditingRank(rank());
      result.current.setRankForm({ rank_code: 'company_officer', display_name: 'Company Officer' });
    });
    await act(async () => {
      await result.current.handleUpdateRank();
    });

    expect(updateRank).toHaveBeenCalledWith('rank-1', {
      display_name: 'Company Officer',
      rank_code: 'company_officer',
    });
  });
});

describe('useRankEditor with code editing withheld', () => {
  beforeEach(installDefaults);

  it('derives a new rank code from its display name', async () => {
    const { result } = renderHook(() => useRankEditor({ allowCodeEdit: false }));

    act(() => {
      result.current.setRankForm({ rank_code: '', display_name: 'Battalion Chief' });
    });
    await act(async () => {
      await result.current.handleAddRank();
    });

    expect(createRank).toHaveBeenCalledWith({
      rank_code: 'battalion_chief',
      display_name: 'Battalion Chief',
      sort_order: 0,
    });
  });

  it('omits the code from an update rather than resending it', async () => {
    const { result } = renderHook(() => useRankEditor({ allowCodeEdit: false }));

    act(() => {
      result.current.setEditingRank(rank());
      result.current.setRankForm({ rank_code: 'captain', display_name: 'Company Officer' });
    });
    await act(async () => {
      await result.current.handleUpdateRank();
    });

    expect(updateRank).toHaveBeenCalledWith('rank-1', { display_name: 'Company Officer' });
  });
});

describe('useRankEditor retiring a rank', () => {
  beforeEach(installDefaults);

  const saveWith = async (stored: ReturnType<typeof rank>, retired: boolean) => {
    const { result } = renderHook(() => useRankEditor({ allowCodeEdit: false }));
    act(() => {
      result.current.setEditingRank(stored);
      result.current.setRankForm({ rank_code: 'captain', display_name: 'Captain', retired });
    });
    await act(async () => {
      await result.current.handleUpdateRank();
    });
  };

  it('retires a rank that is in use', async () => {
    await saveWith(rank(), true);
    expect(updateRank).toHaveBeenCalledWith('rank-1', { display_name: 'Captain', is_active: false });
  });

  it('brings a retired rank back', async () => {
    await saveWith(rank({ is_active: false }), false);
    expect(updateRank).toHaveBeenCalledWith('rank-1', { display_name: 'Captain', is_active: true });
  });

  it('says nothing about it when the switch was not moved', async () => {
    await saveWith(rank({ is_active: false }), true);
    expect(updateRank).toHaveBeenCalledWith('rank-1', { display_name: 'Captain' });
  });
});

describe('useRankEditor loading and failures', () => {
  beforeEach(installDefaults);

  it('loads the ladder on mount', async () => {
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.ranks).toHaveLength(1));
    expect(getRankLadder).toHaveBeenCalled();
  });

  it('reports a failed load rather than an empty ladder', async () => {
    // A department told "no ranks configured" by a failed request would edit a
    // ladder that is not theirs. getRankLadder is what makes this reachable:
    // getRanks routes a non-array body through asArray and hands back [], so
    // the failure never arrives.
    getRankLadder.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useRankEditor());

    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.ranks).toEqual([]);
  });

  it('keeps the last validation answer when the check itself fails', async () => {
    // The check re-runs after every edit, so clearing on failure would make a
    // warning vanish the moment somebody touched anything — reading as "you
    // fixed it" at exactly the moment they would believe it.
    validateRanks.mockResolvedValueOnce({ issues: [{ member_id: 'm1', member_name: 'A', rank_code: 'gone' }] });
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.rankValidationIssues).toHaveLength(1));

    validateRanks.mockRejectedValue(new Error('down'));
    await act(async () => {
      await result.current.fetchRanks();
    });

    expect(result.current.rankValidationIssues).toHaveLength(1);
  });

  it("relays the backend's reason for refusing a delete", async () => {
    // The backend refuses to delete a rank members still hold and says how
    // many. A bare "Failed to remove rank" leaves the administrator with no
    // idea that reassigning those members is the way through.
    deleteRank.mockRejectedValueOnce({
      response: { data: { detail: "Cannot delete rank 'Captain' while it is assigned to 3 members." } },
    });
    const { result } = renderHook(() => useRankEditor());

    await act(async () => {
      await result.current.handleDeleteRank('rank-1');
    });

    expect(toastError).toHaveBeenCalledWith("Cannot delete rank 'Captain' while it is assigned to 3 members.");
  });

  it('refuses to add a rank with no display name', async () => {
    const { result } = renderHook(() => useRankEditor({ allowCodeEdit: false }));

    act(() => {
      result.current.setRankForm({ rank_code: '', display_name: '   ' });
    });
    await act(async () => {
      await result.current.handleAddRank();
    });

    expect(createRank).not.toHaveBeenCalled();
  });
});

describe('useRankEditor seat options', () => {
  beforeEach(installDefaults);

  it("re-reads the seats once the department's settings land", async () => {
    // The cache is filled asynchronously and read synchronously. Reading it at
    // render time and never again means a custom seat appears only when some
    // other screen happened to have warmed the cache first.
    rankEligibleSeatOptions.mockReturnValueOnce(BUILTIN_SEATS).mockReturnValue(WITH_CUSTOM_SEAT);
    const { result } = renderHook(() => useRankEditor());

    await waitFor(() => expect(result.current.seatOptions).toEqual(WITH_CUSTOM_SEAT));
  });

  it('keeps the built-in seats when the settings load fails', async () => {
    // They are correct, just not complete. A picker with no seats at all is
    // worse than one missing the department's own.
    ensureShiftSettingsLoaded.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useRankEditor());

    await waitFor(() => expect(result.current.ranksLoading).toBe(false));
    expect(result.current.seatOptions).toEqual(BUILTIN_SEATS);
  });
});

// App review B21 pass 7: two quick taps on a rank's seat chips sent each list
// built from the rank as last rendered, so the second request dropped the
// first tap's seat.
describe('useRankEditor seat eligibility', () => {
  beforeEach(installDefaults);

  it('keeps both seats when two are tapped before the first save answers', async () => {
    getRankLadder.mockResolvedValue([rank({ eligible_positions: [] })]);
    let releaseFirst: () => void = () => undefined;
    updateRank
      .mockImplementationOnce(() => new Promise<void>((resolve) => (releaseFirst = resolve)))
      .mockResolvedValue({});
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.ranks).toHaveLength(1));
    const loaded = rank({ eligible_positions: [] });

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.handleToggleEligiblePosition(loaded, 'engineer');
      second = result.current.handleToggleEligiblePosition(loaded, 'officer');
    });
    // The first save is on its way before it answers.
    await waitFor(() => expect(updateRank).toHaveBeenCalledTimes(1));
    await act(async () => {
      releaseFirst();
      await first;
      await second;
    });

    expect(updateRank).toHaveBeenCalledTimes(2);
    expect(updateRank.mock.calls[1]?.[1]).toEqual({ eligible_positions: ['engineer', 'officer'] });
  });

  // App review B27 pass 7 (FE2-20): a failed save toasted "Failed" and reread
  // the ladder, but the tap queued behind it still sent its list, which
  // already carried the failed seat, so the server ended up holding the seat
  // the member was told had failed, and the screen showed neither.
  it('does not send a tap queued behind a failed save, and ends on what is stored', async () => {
    getRankLadder.mockResolvedValue([rank({ eligible_positions: [] })]);
    let failFirst: (error: Error) => void = () => undefined;
    updateRank
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (failFirst = reject)))
      .mockResolvedValue({});
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.ranks).toHaveLength(1));
    const loaded = rank({ eligible_positions: [] });
    const loadsBefore = getRankLadder.mock.calls.length;

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.handleToggleEligiblePosition(loaded, 'engineer');
      second = result.current.handleToggleEligiblePosition(loaded, 'officer');
    });
    await waitFor(() => expect(updateRank).toHaveBeenCalledTimes(1));
    await act(async () => {
      failFirst(new Error('boom'));
      await first;
      await second;
    });

    expect(updateRank).toHaveBeenCalledTimes(1);
    expect(getRankLadder.mock.calls.length).toBeGreaterThan(loadsBefore);
    expect(result.current.ranks[0]?.eligible_positions).toEqual([]);
  });
});

describe('useRankEditor keeping the ladder and its readers in step', () => {
  beforeEach(() => {
    installDefaults();
    vi.mocked(invalidateRanksCache).mockReset();
  });

  // Deleting a rank leaves a gap in the stored order. Sending the row count
  // put a new rank above the ones left, and a rank's order decides which
  // restricted inventory its holders see.
  it('adds a rank below the lowest one after a gap', async () => {
    getRankLadder.mockResolvedValue([rank({ sort_order: 0 }), rank({ id: 'rank-9', sort_order: 6 })]);
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.ranks).toHaveLength(2));

    act(() => {
      result.current.setRankForm({ rank_code: 'corporal', display_name: 'Corporal' });
    });
    await act(async () => {
      await result.current.handleAddRank();
    });

    expect(createRank).toHaveBeenCalledWith(expect.objectContaining({ sort_order: 7 }));
  });

  it('does not rename a code stored with capitals when only the name changes', async () => {
    const { result } = renderHook(() => useRankEditor());
    act(() => {
      result.current.setEditingRank(rank({ rank_code: 'Battalion Chief', is_built_in: false }));
      result.current.setRankForm({ rank_code: 'Battalion Chief', display_name: 'Division Chief' });
    });
    await act(async () => {
      await result.current.handleUpdateRank();
    });

    expect(updateRank).toHaveBeenCalledWith('rank-1', { display_name: 'Division Chief' });
  });

  it('has other screens read the ladder again after a move', async () => {
    getRankLadder.mockResolvedValue([rank(), rank({ id: 'rank-2', sort_order: 1 })]);
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.ranks).toHaveLength(2));
    vi.mocked(invalidateRanksCache).mockClear();

    await act(async () => {
      await result.current.handleMoveRank(0, 'down');
    });

    expect(invalidateRanksCache).toHaveBeenCalled();
  });

  it('has other screens read the ladder again after a seat change', async () => {
    const { result } = renderHook(() => useRankEditor());
    await waitFor(() => expect(result.current.ranks).toHaveLength(1));
    vi.mocked(invalidateRanksCache).mockClear();

    await act(async () => {
      await result.current.handleToggleEligiblePosition(rank(), 'driver');
    });

    expect(invalidateRanksCache).toHaveBeenCalled();
  });
});
