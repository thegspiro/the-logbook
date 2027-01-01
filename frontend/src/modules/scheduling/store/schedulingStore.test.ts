import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock services BEFORE importing the store
const mockGetUsers = vi.fn();
const mockGetTemplates = vi.fn();
const mockGetBasicApparatus = vi.fn();
const mockGetApparatusOptions = vi.fn();
const mockGetSummary = vi.fn();
const mockGetFeatureSettings = vi.fn();
const mockGetOrgSettings = vi.fn();

vi.mock('../services/api', () => ({
  schedulingService: {
    getTemplates: (...args: unknown[]) => mockGetTemplates(...args) as unknown,
    getBasicApparatus: (...args: unknown[]) => mockGetBasicApparatus(...args) as unknown,
    getApparatusOptions: (...args: unknown[]) => mockGetApparatusOptions(...args) as unknown,
    getSummary: (...args: unknown[]) => mockGetSummary(...args) as unknown,
    getFeatureSettings: (...args: unknown[]) => mockGetFeatureSettings(...args) as unknown,
  },
}));

vi.mock('../../../services/api', () => ({
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
  organizationService: {
    getSettings: (...args: unknown[]) => mockGetOrgSettings(...args) as unknown,
  },
}));

import { useSchedulingStore } from './schedulingStore';
import { DEFAULT_SIGNUP_WINDOW } from '../utils/shiftBoard';
import { UserStatus } from '../../../constants/enums';

describe('schedulingStore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset store between tests
    useSchedulingStore.setState({
      members: [],
      membersLoaded: false,
      membersLoading: false,
      templates: [],
      templatesLoaded: false,
      templatesLoading: false,
      apparatus: [],
      apparatusLoaded: false,
      shiftApparatus: [],
      shiftApparatusLoaded: false,
      summary: null,
      summaryLoading: false,
      summaryError: null,
      settingsLoaded: false,
      signupClosesMinutesBefore: 0,
      lateSignupGraceMinutes: 60,
      openEndedCushionHours: DEFAULT_SIGNUP_WINDOW.openEndedCushionHours,
      callTypeLabels: {},
    });
    // `vi.clearAllMocks` resets calls but not implementations, so this block
    // installs its own default rather than running on a neighbour's (pitfall
    // #28).
    mockGetFeatureSettings.mockReset();
    mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    mockGetOrgSettings.mockReset();
    mockGetOrgSettings.mockResolvedValue({ contact_info_visibility: {} });
  });

  describe('loadMembers', () => {
    it('should load and normalize active members', async () => {
      mockGetUsers.mockResolvedValue([
        { id: '1', first_name: 'Jane', last_name: 'Doe', email: 'jane@test.com', status: 'active' },
        { id: '2', first_name: 'John', last_name: 'Smith', email: 'john@test.com', status: 'active' },
        { id: '3', first_name: 'Bob', last_name: 'Inactive', email: 'bob@test.com', status: 'suspended' },
      ]);

      await useSchedulingStore.getState().loadMembers();
      const state = useSchedulingStore.getState();

      expect(state.membersLoaded).toBe(true);
      expect(state.membersLoading).toBe(false);
      expect(state.members).toHaveLength(2);
      expect(state.members[0]).toEqual({ id: '1', label: 'Jane Doe', outreachEligible: true });
      expect(state.members[1]).toEqual({ id: '2', label: 'John Smith', outreachEligible: true });
    });

    it('should not re-fetch if already loaded', async () => {
      useSchedulingStore.setState({ membersLoaded: true });

      await useSchedulingStore.getState().loadMembers();

      expect(mockGetUsers).not.toHaveBeenCalled();
    });

    it('should not re-fetch if currently loading', async () => {
      useSchedulingStore.setState({ membersLoading: true });

      await useSchedulingStore.getState().loadMembers();

      expect(mockGetUsers).not.toHaveBeenCalled();
    });

    it('should handle fetch failure gracefully', async () => {
      mockGetUsers.mockRejectedValue(new Error('Network error'));

      await useSchedulingStore.getState().loadMembers();
      const state = useSchedulingStore.getState();

      expect(state.membersLoading).toBe(false);
      expect(state.members).toEqual([]);
    });

    it('offers suspended members only where the department lets them work shifts', async () => {
      const users = [
        { id: '1', first_name: 'Jane', last_name: 'Doe', email: 'jane@test.com', status: 'active' },
        { id: '2', first_name: 'Sam', last_name: 'Suspended', email: 'sam@test.com', status: 'suspended' },
        { id: '3', first_name: 'Rita', last_name: 'Retired', email: 'rita@test.com', status: 'deceased' },
      ];
      mockGetUsers.mockResolvedValue(users);

      await useSchedulingStore.getState().loadMembers();
      expect(useSchedulingStore.getState().members.map((m) => m.id)).toEqual(['1']);

      useSchedulingStore.setState({ members: [], membersLoaded: false });
      mockGetOrgSettings.mockResolvedValue({ suspension: { may_work_shifts: true } });

      await useSchedulingStore.getState().loadMembers();
      expect(useSchedulingStore.getState().members.map((m) => m.id)).toEqual(['1', '2']);
    });

    it('keeps a suspended member off outreach sheets unless events are allowed too', async () => {
      mockGetUsers.mockResolvedValue([
        { id: '1', first_name: 'Jane', last_name: 'Doe', email: 'jane@test.com', status: 'active' },
        { id: '2', first_name: 'Sam', last_name: 'Suspended', email: 'sam@test.com', status: 'suspended' },
      ]);
      mockGetOrgSettings.mockResolvedValue({ suspension: { may_work_shifts: true } });

      await useSchedulingStore.getState().loadMembers();
      expect(useSchedulingStore.getState().members.map((m) => [m.id, m.outreachEligible])).toEqual([
        ['1', true],
        ['2', false],
      ]);

      useSchedulingStore.setState({ members: [], membersLoaded: false });
      mockGetOrgSettings.mockResolvedValue({ suspension: { may_work_shifts: true, may_attend_events: true } });

      await useSchedulingStore.getState().loadMembers();
      expect(useSchedulingStore.getState().members.map((m) => [m.id, m.outreachEligible])).toEqual([
        ['1', true],
        ['2', true],
      ]);
    });

    it('reads a failed settings load as suspended members off the roster', async () => {
      mockGetUsers.mockResolvedValue([
        { id: '2', first_name: 'Sam', last_name: 'Suspended', email: 'sam@test.com', status: 'suspended' },
      ]);
      mockGetOrgSettings.mockRejectedValue(new Error('offline'));

      await useSchedulingStore.getState().loadMembers();

      expect(useSchedulingStore.getState().membersLoaded).toBe(true);
      expect(useSchedulingStore.getState().members).toEqual([]);
    });

    it('should fall back to email for members without names', async () => {
      mockGetUsers.mockResolvedValue([
        { id: '1', first_name: '', last_name: '', email: 'no-name@test.com', status: 'active' },
      ]);

      await useSchedulingStore.getState().loadMembers();

      expect(useSchedulingStore.getState().members[0]?.label).toBe('no-name@test.com');
    });
  });

  describe('loadTemplates', () => {
    it('should load active templates', async () => {
      const templates = [
        { id: 't1', name: 'Day Shift', is_active: true },
        { id: 't2', name: 'Night Shift', is_active: true },
      ];
      mockGetTemplates.mockResolvedValue(templates);

      await useSchedulingStore.getState().loadTemplates();
      const state = useSchedulingStore.getState();

      expect(state.templatesLoaded).toBe(true);
      expect(state.templates).toEqual(templates);
      expect(mockGetTemplates).toHaveBeenCalledWith({ active_only: true });
    });

    it('should mark loaded even on error to prevent retry loop', async () => {
      mockGetTemplates.mockRejectedValue(new Error('API error'));

      await useSchedulingStore.getState().loadTemplates();

      expect(useSchedulingStore.getState().templatesLoaded).toBe(true);
      expect(useSchedulingStore.getState().templatesError).toBe('API error');
    });

    it('clears the failure once a retry succeeds', async () => {
      useSchedulingStore.setState({ templatesLoaded: true, templatesError: 'API error' });
      mockGetTemplates.mockResolvedValue([]);

      useSchedulingStore.getState().invalidateTemplates();
      await useSchedulingStore.getState().loadTemplates();

      expect(useSchedulingStore.getState().templatesLoaded).toBe(true);
      expect(useSchedulingStore.getState().templatesError).toBeNull();
    });
  });

  describe('loadApparatus', () => {
    it('should load apparatus list', async () => {
      const apparatus = [{ id: 'a1', name: 'Engine 1', unit_number: 'E1', apparatus_type: 'engine', is_active: true }];
      mockGetBasicApparatus.mockResolvedValue(apparatus);

      await useSchedulingStore.getState().loadApparatus();

      expect(useSchedulingStore.getState().apparatus).toEqual(apparatus);
      expect(useSchedulingStore.getState().apparatusLoaded).toBe(true);
    });
  });

  // Create Shift read loadApparatus's BasicApparatus list, so a department on
  // the Apparatus module had no vehicle to choose and every shift was created
  // off-rig, its equipment checks never coming due.
  describe('loadShiftApparatus', () => {
    beforeEach(() => {
      mockGetApparatusOptions.mockReset();
    });

    it('loads full apparatus records from the unified options', async () => {
      mockGetApparatusOptions.mockResolvedValue({
        source: 'apparatus',
        options: [{ id: 'full-1', name: 'Engine 1', unit_number: 'E1', apparatus_type: 'engine', source: 'apparatus' }],
      });

      await useSchedulingStore.getState().loadShiftApparatus();

      expect(useSchedulingStore.getState().shiftApparatus.map((a) => a.id)).toEqual(['full-1']);
      expect(useSchedulingStore.getState().shiftApparatusLoaded).toBe(true);
      expect(mockGetBasicApparatus).not.toHaveBeenCalled();
    });

    it('drops type placeholders, which are not a vehicle a shift can sit on', async () => {
      mockGetApparatusOptions.mockResolvedValue({
        source: 'default',
        options: [{ name: 'Engine', apparatus_type: 'engine', source: 'default' }],
      });

      await useSchedulingStore.getState().loadShiftApparatus();

      expect(useSchedulingStore.getState().shiftApparatus).toEqual([]);
    });

    it('reads the list again each time, so a vehicle added since is offered', async () => {
      mockGetApparatusOptions.mockResolvedValueOnce({
        source: 'basic',
        options: [{ id: 'basic-1', name: 'Medic 1', unit_number: 'M1', apparatus_type: 'ambulance', source: 'basic' }],
      });
      await useSchedulingStore.getState().loadShiftApparatus();

      mockGetApparatusOptions.mockResolvedValueOnce({
        source: 'apparatus',
        options: [{ id: 'full-1', name: 'M1', unit_number: 'M1', apparatus_type: 'ambulance', source: 'apparatus' }],
      });
      await useSchedulingStore.getState().loadShiftApparatus();

      expect(useSchedulingStore.getState().shiftApparatus.map((a) => a.id)).toEqual(['full-1']);
    });

    it('keeps the list it has when reading it again fails', async () => {
      mockGetApparatusOptions.mockResolvedValueOnce({
        source: 'apparatus',
        options: [{ id: 'full-1', name: 'M1', unit_number: 'M1', apparatus_type: 'ambulance', source: 'apparatus' }],
      });
      await useSchedulingStore.getState().loadShiftApparatus();
      mockGetApparatusOptions.mockRejectedValueOnce(new Error('network'));

      await useSchedulingStore.getState().loadShiftApparatus();

      expect(mockGetApparatusOptions).toHaveBeenCalledTimes(2);
      expect(useSchedulingStore.getState().shiftApparatus.map((a) => a.id)).toEqual(['full-1']);
    });

    it('marks itself loaded on failure so it does not retry in a loop', async () => {
      mockGetApparatusOptions.mockRejectedValue(new Error('network'));

      await useSchedulingStore.getState().loadShiftApparatus();

      expect(useSchedulingStore.getState().shiftApparatusLoaded).toBe(true);
      expect(useSchedulingStore.getState().shiftApparatus).toEqual([]);
    });
  });

  describe('loadSummary', () => {
    it('should load scheduling summary', async () => {
      const summary = {
        shifts_scheduled: 10,
        shifts_scheduled_this_week: 3,
        shifts_scheduled_this_month: 12,
        hours_worked_this_month: 144,
      };
      mockGetSummary.mockResolvedValue(summary);

      await useSchedulingStore.getState().loadSummary();

      expect(useSchedulingStore.getState().summary).toEqual(summary);
    });

    it('should handle error gracefully', async () => {
      mockGetSummary.mockRejectedValue(new Error('fail'));

      await useSchedulingStore.getState().loadSummary();

      const state = useSchedulingStore.getState();
      expect(state.summary).toBeNull();
      expect(state.summaryLoading).toBe(false);
      expect(state.summaryError).toBe('fail');
    });

    it('should clear error on successful reload', async () => {
      useSchedulingStore.setState({ summaryError: 'previous error' });
      const summary = {
        shifts_scheduled: 5,
        shifts_scheduled_this_week: 2,
        shifts_scheduled_this_month: 8,
        hours_worked_this_month: 96,
      };
      mockGetSummary.mockResolvedValue(summary);

      await useSchedulingStore.getState().loadSummary();

      const state = useSchedulingStore.getState();
      expect(state.summaryError).toBeNull();
      expect(state.summary).toEqual(summary);
    });
  });

  describe('loadInitialData', () => {
    it('should load all reference data in parallel', async () => {
      mockGetUsers.mockResolvedValue([]);
      mockGetTemplates.mockResolvedValue([]);
      mockGetBasicApparatus.mockResolvedValue([]);
      mockGetApparatusOptions.mockReset();
      mockGetApparatusOptions.mockResolvedValue({ options: [], source: 'default' });

      await useSchedulingStore.getState().loadInitialData();

      expect(mockGetUsers).toHaveBeenCalledExactlyOnceWith();
      expect(mockGetTemplates).toHaveBeenCalledExactlyOnceWith({ active_only: true });
      expect(mockGetBasicApparatus).toHaveBeenCalledExactlyOnceWith();
      expect(mockGetApparatusOptions).toHaveBeenCalledExactlyOnceWith();
    });

    it('should skip already-loaded data', async () => {
      useSchedulingStore.setState({
        membersLoaded: true,
        templatesLoaded: true,
        apparatusLoaded: true,
      });
      mockGetApparatusOptions.mockResolvedValue({ source: 'default', options: [] });

      await useSchedulingStore.getState().loadInitialData();

      expect(mockGetUsers).not.toHaveBeenCalled();
      expect(mockGetTemplates).not.toHaveBeenCalled();
      expect(mockGetBasicApparatus).not.toHaveBeenCalled();
      // The vehicles a shift can go on are the exception: they are read again
      // each time, so one added since is offered.
      expect(mockGetApparatusOptions).toHaveBeenCalledTimes(1);
    });
  });

  describe('loadSettings signup window', () => {
    beforeEach(() => {
      mockGetFeatureSettings.mockReset();
      mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    });

    it('maps the department window onto the store', async () => {
      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: false,
        signup_closes_minutes_before: 30,
        late_signup_grace_minutes: 15,
      });

      await useSchedulingStore.getState().loadSettings();

      expect(useSchedulingStore.getState().signupClosesMinutesBefore).toBe(30);
      expect(useSchedulingStore.getState().lateSignupGraceMinutes).toBe(15);
    });

    it('keeps a zero rather than treating it as unset', async () => {
      // 0 means "closes exactly at the start"; `||` would silently replace it
      // with the default and quietly widen the department's window.
      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: false,
        signup_closes_minutes_before: 0,
        late_signup_grace_minutes: 0,
      });

      await useSchedulingStore.getState().loadSettings();

      expect(useSchedulingStore.getState().lateSignupGraceMinutes).toBe(0);
    });

    it('falls back to the built-in window when the server omits the fields', async () => {
      await useSchedulingStore.getState().loadSettings();

      expect(useSchedulingStore.getState().signupClosesMinutesBefore).toBe(0);
      expect(useSchedulingStore.getState().lateSignupGraceMinutes).toBe(60);
    });
  });

  describe('loadSettings call type labels', () => {
    beforeEach(() => {
      mockGetFeatureSettings.mockReset();
      mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    });

    it('indexes the department labels by slug', async () => {
      // Every screen that shows a stored call type resolves it through here;
      // the slug is what is stored precisely so the label can change.
      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: false,
        call_tracking: {
          mode: 'count_only',
          call_types: [
            { slug: 'mutual_aid', label: 'Mutual Aid', active: true },
            { slug: 'brush', label: 'Brush', active: false },
          ],
        },
      });

      await useSchedulingStore.getState().loadSettings();

      // The retired one is in the map too — its history still has to render.
      expect(useSchedulingStore.getState().callTypeLabels).toEqual({
        mutual_aid: 'Mutual Aid',
        brush: 'Brush',
      });
    });

    it('is empty rather than absent when the server sends no types', async () => {
      await useSchedulingStore.getState().loadSettings();
      expect(useSchedulingStore.getState().callTypeLabels).toEqual({});
    });
  });

  describe('resetSettings', () => {
    beforeEach(() => {
      mockGetFeatureSettings.mockReset();
      mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    });

    it('lets the next sign-in re-fetch rather than reusing the cache', async () => {
      // On a shared station computer the tab outlives the member. Without the
      // reset, `settingsLoaded` short-circuits the fetch and the next member
      // reads the previous department's settings.
      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: true,
        call_tracking: { mode: 'count_only', call_types: [{ slug: 'fire', label: 'Fire' }] },
      });
      await useSchedulingStore.getState().loadSettings();
      expect(useSchedulingStore.getState().settingsLoaded).toBe(true);

      useSchedulingStore.getState().resetSettings();

      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);
      expect(useSchedulingStore.getState().callTypeLabels).toEqual({});
      expect(useSchedulingStore.getState().platoonsEnabled).toBe(false);
      expect(useSchedulingStore.getState().callTrackingMode).toBe('detailed');

      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: false,
        call_tracking: { mode: 'count_only', call_types: [{ slug: 'brush', label: 'Brush' }] },
      });
      await useSchedulingStore.getState().loadSettings();

      expect(useSchedulingStore.getState().callTypeLabels).toEqual({ brush: 'Brush' });
    });

    it("drops the previous department's shift apparatus too", () => {
      useSchedulingStore.setState({
        shiftApparatus: [{ id: 'full-1', name: 'Engine 1', apparatus_type: 'engine', source: 'apparatus' }],
        shiftApparatusLoaded: true,
      });

      useSchedulingStore.getState().resetSettings();

      expect(useSchedulingStore.getState().shiftApparatus).toEqual([]);
      expect(useSchedulingStore.getState().shiftApparatusLoaded).toBe(false);
    });
  });

  describe('resetSettings against an in-flight request', () => {
    beforeEach(() => {
      mockGetFeatureSettings.mockReset();
      mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    });

    it('drops a response that started before the account changed', async () => {
      // Nulling the shared promise neither cancels the request nor stops its
      // closure running, so without a generation check the response lands
      // after the reset and repopulates the previous department's values with
      // `settingsLoaded` true — the leak the reset exists to close.
      let release: (v: unknown) => void = () => {};
      mockGetFeatureSettings.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        })
      );

      const inFlight = useSchedulingStore.getState().loadSettings();
      useSchedulingStore.getState().resetSettings();

      release({
        platoons_enabled: true,
        call_tracking: { mode: 'count_only', call_types: [{ slug: 'fire', label: 'Fire' }] },
      });
      await inFlight;

      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);
      expect(useSchedulingStore.getState().callTypeLabels).toEqual({});
      expect(useSchedulingStore.getState().platoonsEnabled).toBe(false);
    });

    it('drops an in-flight roster that started under the previous account', async () => {
      // Clearing the state does nothing to a request already awaiting a
      // response: it lands afterwards and writes the previous department's
      // roster back in, with its loaded flag set so nothing refetches.
      let release: (v: unknown) => void = () => {};
      mockGetUsers.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        })
      );

      const inFlight = useSchedulingStore.getState().loadMembers();
      useSchedulingStore.getState().resetSettings();

      release([{ id: 'u1', first_name: 'Prior', last_name: 'Member', status: UserStatus.ACTIVE }]);
      await inFlight;

      expect(useSchedulingStore.getState().members).toEqual([]);
      expect(useSchedulingStore.getState().membersLoaded).toBe(false);
    });

    it('clears every organization-scoped value, not just the settings', () => {
      // `loadInitialData` skips a fetch whose loaded flag is set, so a
      // surviving roster is served to the next account.
      useSchedulingStore.setState({
        members: [{ id: 'u1' }] as never,
        membersLoaded: true,
        templates: [{ id: 't1' }] as never,
        templatesLoaded: true,
        apparatus: [{ id: 'a1' }] as never,
        apparatusLoaded: true,
        summary: { total: 1 } as never,
      });

      useSchedulingStore.getState().resetSettings();

      const s = useSchedulingStore.getState();
      expect(s.members).toEqual([]);
      expect(s.membersLoaded).toBe(false);
      expect(s.templates).toEqual([]);
      expect(s.templatesLoaded).toBe(false);
      expect(s.apparatus).toEqual([]);
      expect(s.apparatusLoaded).toBe(false);
      expect(s.summary).toBeNull();
    });
  });

  describe('loadSettings request sharing', () => {
    beforeEach(() => {
      mockGetFeatureSettings.mockReset();
      mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    });

    it('shares one request across concurrent callers', async () => {
      // A board mounts the shift board, two calendar variants, a day panel and
      // one seat list per shift, each reading the signup window; the
      // `settingsLoaded` guard cannot dedupe them because none has resolved.
      let resolve: ((v: unknown) => void) | undefined;
      mockGetFeatureSettings.mockReturnValue(
        new Promise((r) => {
          resolve = r;
        })
      );

      const load = useSchedulingStore.getState().loadSettings;
      const inFlight = [load(), load(), load()];
      resolve?.({ platoons_enabled: false });
      await Promise.all(inFlight);

      expect(mockGetFeatureSettings).toHaveBeenCalledTimes(1);
    });

    it('retries after a failed load rather than caching the fallback', async () => {
      // The settings now carry the signup window. Caching the permissive
      // fallback for the session would make every scheduling screen offer
      // signups the server refuses, for a department with a real cutoff.
      mockGetFeatureSettings.mockRejectedValueOnce(new Error('network'));

      await useSchedulingStore.getState().loadSettings();
      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);

      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: false,
        signup_closes_minutes_before: 45,
        late_signup_grace_minutes: 15,
      });
      await useSchedulingStore.getState().loadSettings();

      expect(useSchedulingStore.getState().settingsLoaded).toBe(true);
      expect(useSchedulingStore.getState().signupClosesMinutesBefore).toBe(45);
    });
  });

  describe('invalidateSettings', () => {
    beforeEach(() => {
      mockGetFeatureSettings.mockReset();
      mockGetFeatureSettings.mockResolvedValue({ platoons_enabled: false });
    });

    it('discards a response that was already in flight when it was called', async () => {
      // An administrator leaves scheduling while the GET is pending, saves the
      // checklist timing on another module's page, and the older response
      // lands afterwards. Applying it would write the pre-save cushion back
      // and mark it loaded, so nothing refetches for the rest of the session.
      let resolve: ((v: unknown) => void) | undefined;
      mockGetFeatureSettings.mockReturnValue(
        new Promise((r) => {
          resolve = r;
        })
      );

      const inFlight = useSchedulingStore.getState().loadSettings();
      useSchedulingStore.getState().invalidateSettings();
      resolve?.({ platoons_enabled: false, open_ended_shift_cushion_hours: 12 });
      await inFlight;

      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);
      expect(useSchedulingStore.getState().openEndedCushionHours).toBe(DEFAULT_SIGNUP_WINDOW.openEndedCushionHours);
    });

    it('lets the next caller issue a fresh request rather than joining the stale one', async () => {
      // Clearing the flag alone leaves `settingsRequest` set, so the next
      // mount attaches to the superseded request and never asks again.
      let resolve: ((v: unknown) => void) | undefined;
      mockGetFeatureSettings.mockReturnValueOnce(
        new Promise((r) => {
          resolve = r;
        })
      );

      const inFlight = useSchedulingStore.getState().loadSettings();
      useSchedulingStore.getState().invalidateSettings();

      mockGetFeatureSettings.mockResolvedValue({
        platoons_enabled: false,
        open_ended_shift_cushion_hours: 72,
      });
      await useSchedulingStore.getState().loadSettings();
      resolve?.({ platoons_enabled: false, open_ended_shift_cushion_hours: 12 });
      await inFlight;

      expect(mockGetFeatureSettings).toHaveBeenCalledTimes(2);
      expect(useSchedulingStore.getState().openEndedCushionHours).toBe(72);
      expect(useSchedulingStore.getState().settingsLoaded).toBe(true);
    });
  });
});
