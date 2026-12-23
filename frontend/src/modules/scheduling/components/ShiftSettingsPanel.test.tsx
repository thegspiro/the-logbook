import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { DEFAULT_SETTINGS } from '../types/shiftSettings';
import type { ShiftSettings } from '../types/shiftSettings';
import type { SettingsTab } from './schedulingSettingsSections';

// Department-wide settings are backend-backed (services/shiftSettingsApi);
// the panel must load/save/reset through that service, never localStorage.
const mockLoadShiftSettings = vi.fn();
const mockSaveShiftSettings = vi.fn();
const mockResetShiftSettings = vi.fn();

vi.mock('../services/shiftSettingsApi', () => ({
  loadShiftSettings: (...args: unknown[]) => mockLoadShiftSettings(...args) as unknown,
  getCachedShiftSettings: () => ({ ...DEFAULT_SETTINGS }),
  shiftSettingsService: {
    saveShiftSettings: (...args: unknown[]) => mockSaveShiftSettings(...args) as unknown,
    resetShiftSettings: (...args: unknown[]) => mockResetShiftSettings(...args) as unknown,
  },
}));

const storeState = {
  platoonsEnabled: false,
  loadSettings: vi.fn(),
  setPlatoonsEnabled: vi.fn(),
};

// setState too: a feature save mirrors its answer into the store, and without
// it every successful save in this file threw after the request had gone out.
const mockStoreSetState = vi.fn();
vi.mock('../store/schedulingStore', () => ({
  useSchedulingStore: Object.assign(
    (selector?: (s: typeof storeState) => unknown) => (selector ? selector(storeState) : storeState),
    { setState: (...a: unknown[]) => mockStoreSetState(...a) as unknown }
  ),
}));

const mockUpdateFeatureSettings = vi.fn();

vi.mock('../../../hooks/useMembershipTierOptions', () => ({
  useMembershipTierOptions: () => ({ tiers: mockTiers(), loaded: true }),
}));
const mockTiers = vi.fn(() => [] as { id: string; name: string }[]);

vi.mock('../services/api', () => ({
  schedulingService: {
    getFeatureSettings: vi.fn().mockResolvedValue({
      platoons_enabled: false,
      max_hours_per_window: 0,
      hours_window_days: 7,
      auto_generate_enabled: false,
      auto_generate_weeks: 4,
      require_end_of_shift_checks: false,
      restrict_checkin_to_assigned: false,
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      enforce_evoc: true,
    }),
    // Arrow-deferred so the hoisted factory can reference the const below it.
    updateFeatureSettings: (...a: unknown[]) => mockUpdateFeatureSettings(...a) as unknown,
  },
}));

// The section bodies each own their data loading; this test is about which
// chrome the panel wraps them in, so stub them out. Each factory is inlined
// because vi.mock is hoisted above any shared helper.
vi.mock('./SchedulingNotificationsPanel', () => ({
  SchedulingNotificationsPanel: () => <div>SchedulingNotificationsPanel</div>,
}));
vi.mock('./TemplatesOverviewCard', () => ({ TemplatesOverviewCard: () => <div>TemplatesOverviewCard</div> }));
vi.mock('./ApparatusTypeDefaultsCard', () => ({
  ApparatusTypeDefaultsCard: () => <div>ApparatusTypeDefaultsCard</div>,
}));
vi.mock('./ResourceTypeDefaultsCard', () => ({ ResourceTypeDefaultsCard: () => <div>ResourceTypeDefaultsCard</div> }));
vi.mock('./DepartmentDefaultsCard', () => ({ DepartmentDefaultsCard: () => <div>DepartmentDefaultsCard</div> }));
vi.mock('./PositionNamesCard', () => ({ PositionNamesCard: () => <div>PositionNamesCard</div> }));
// A stand-in that makes one choice, so the save can be shown to carry it.
vi.mock('./SeatTrainersCard', () => ({
  SeatTrainersCard: ({
    onSettingsChange,
  }: {
    onSettingsChange: (updater: (prev: ShiftSettings) => ShiftSettings) => void;
  }) => (
    <div>
      SeatTrainersCard
      <button
        type="button"
        onClick={() =>
          onSettingsChange((prev) => ({
            ...prev,
            trainerQualifications: { ...prev.trainerQualifications, ems: 'paramedic' },
          }))
        }
      >
        Choose an EMT trainer card
      </button>
    </div>
  ),
}));
vi.mock('./EquipmentCheckTemplateList', () => ({
  EquipmentCheckTemplateList: () => <div>EquipmentCheckTemplateList</div>,
}));
vi.mock('./EligibilitySettingsCard', () => ({ EligibilitySettingsCard: () => <div>EligibilitySettingsCard</div> }));
vi.mock('./ShiftReportsSettingsPanel', () => ({
  ShiftReportsSettingsPanel: () => <div>ShiftReportsSettingsPanel</div>,
}));
vi.mock('./PlatoonRosterPanel', () => ({ PlatoonRosterPanel: () => <div>PlatoonRosterPanel</div> }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import toast from 'react-hot-toast';
import { ShiftSettingsPanel } from './ShiftSettingsPanel';
import { schedulingService } from '../services/api';
import type { SchedulingFeatureSettings } from '../services/api';

const renderPanel = (activeTab: SettingsTab) =>
  renderWithRouter(
    <ShiftSettingsPanel
      templates={[]}
      apparatusList={[]}
      onNavigateToTemplates={vi.fn()}
      activeTab={activeTab}
      onTabChange={vi.fn()}
    />
  );

describe('ShiftSettingsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockSaveShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockResetShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockUpdateFeatureSettings.mockResolvedValue({});
  });

  it('renders the requested section only', () => {
    renderPanel('eligibility');

    expect(screen.getByText('EligibilitySettingsCard')).toBeInTheDocument();
    expect(screen.queryByText('SchedulingNotificationsPanel')).not.toBeInTheDocument();
  });

  // The footer writes only the locally-stored settings object. It used to show
  // on every section, so switching to Notifications or Shift Reports offered a
  // Save button that flashed "Settings saved" without touching their values.
  describe.each<SettingsTab>(['general', 'apparatus'])('on the %s section', (tab) => {
    it('offers the Save/Reset footer', () => {
      renderPanel(tab);

      expect(screen.getByRole('button', { name: 'Save Settings' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeInTheDocument();
    });
  });

  // Every section outside LOCALLY_SAVED_SECTIONS owns its own save control.
  // (An 'equipment' section used to be listed here; its settings were stored
  // and read by nothing, so the section was removed from SettingsTab outright.)
  describe.each<SettingsTab>(['platoons', 'eligibility', 'notifications', 'shift-reports', 'outside-apparatus'])(
    'on the %s section',
    (tab) => {
      it('hides the Save/Reset footer it would not act on', () => {
        renderPanel(tab);

        expect(screen.queryByRole('button', { name: 'Save Settings' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Reset to defaults' })).not.toBeInTheDocument();
      });
    }
  );

  // Four General cards are drawn only once the feature settings arrive, above
  // the template and defaults cards, so those wait for the answer.
  it('keeps the General cards after the first invisible until the feature settings answer', async () => {
    const HIDES_ALL_BUT_FIRST = '[&>*:not(:first-child)]:invisible';
    let settle: (value: SchedulingFeatureSettings) => void = () => {};
    vi.mocked(schedulingService.getFeatureSettings).mockReturnValueOnce(
      new Promise<SchedulingFeatureSettings>((resolve) => (settle = resolve))
    );
    renderPanel('general');
    const general = () => screen.getByTestId('general-settings');
    expect(general()).toHaveClass(HIDES_ALL_BUT_FIRST);

    settle({ hours_window_days: 7 } as SchedulingFeatureSettings);
    await waitFor(() => expect(general()).not.toHaveClass(HIDES_ALL_BUT_FIRST));
  });

  it('no longer renders its own heading — the page owns the title', () => {
    renderPanel('general');

    expect(screen.queryByRole('heading', { name: /Shift Settings/i })).not.toBeInTheDocument();
  });

  it('loads the department settings from the backend on mount, migrating any local copy', async () => {
    renderPanel('general');

    await waitFor(() => {
      expect(mockLoadShiftSettings).toHaveBeenCalledWith({ migrateLocal: true, failClosed: true });
    });
  });

  it('saves through the backend service and confirms', async () => {
    const user = userEvent.setup();
    renderPanel('general');
    // Save waits for the department's settings to load.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(mockSaveShiftSettings).toHaveBeenCalledWith(
      expect.objectContaining({ defaultDurationHours: DEFAULT_SETTINGS.defaultDurationHours })
    );
    expect(await screen.findByText('Settings saved')).toBeInTheDocument();
  });

  it('places the seat trainers card straight after the position names', () => {
    renderPanel('general');

    expect(screen.getByTestId('general-settings')).toHaveTextContent(/PositionNamesCardSeatTrainersCard/);
  });

  it('saves the whole trainer-card map, a new choice beside the ones already stored', async () => {
    const user = userEvent.setup();
    renderPanel('general');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Choose an EMT trainer card' }));
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(mockSaveShiftSettings).toHaveBeenCalledTimes(1);
    expect(mockSaveShiftSettings).toHaveBeenCalledWith({
      ...DEFAULT_SETTINGS,
      trainerQualifications: { driver: 'driver_trainer', officer: 'officer_trainer', ems: 'paramedic' },
    });
  });

  it('resets through the backend service', async () => {
    const user = userEvent.setup();
    renderPanel('general');

    await user.click(await screen.findByRole('button', { name: 'Reset to defaults' }));
    await user.click(await screen.findByRole('button', { name: 'Reset settings' }));

    await waitFor(() => {
      expect(mockResetShiftSettings).toHaveBeenCalledTimes(1);
    });
  });

  // App review B19 pass 7: Reset deletes the department's settings for every
  // member at once, on a single tap.
  it('asks before resetting, and resets nothing when the officer keeps them', async () => {
    const user = userEvent.setup();
    renderPanel('general');

    await user.click(await screen.findByRole('button', { name: 'Reset to defaults' }));
    await user.click(await screen.findByRole('button', { name: 'Keep settings' }));

    expect(mockResetShiftSettings).not.toHaveBeenCalled();
  });

  // App review B19 pass 7: a failed load showed the built-in defaults as if
  // they were the department's, and Save wrote them over the stored ones.
  it('will not save defaults over settings it could not load', async () => {
    mockLoadShiftSettings.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderPanel('general');

    expect(await screen.findByText(/settings could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Settings' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled());
    expect(screen.queryByText(/settings could not be loaded/i)).not.toBeInTheDocument();
  });

  it('shows EVOC driver enforcement as on, matching the backend default', async () => {
    renderPanel('general');
    const toggle = await screen.findByRole('switch', { name: /enforce evoc for drivers/i });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('turns EVOC driver enforcement off through the backend', async () => {
    const user = userEvent.setup();
    renderPanel('general');
    const toggle = await screen.findByRole('switch', { name: /enforce evoc for drivers/i });

    await user.click(toggle);

    await waitFor(() => expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({ enforce_evoc: false }));
  });

  it('shows outside-shift approval as off when the response omits it, matching the backend default', async () => {
    renderPanel('general');
    const toggle = await screen.findByRole('switch', { name: /require approval for outside-department shifts/i });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
  });

  it('turns outside-shift approval on through the backend', async () => {
    const user = userEvent.setup();
    renderPanel('general');
    const toggle = await screen.findByRole('switch', { name: /require approval for outside-department shifts/i });

    await user.click(toggle);

    await waitFor(() =>
      expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({ external_shifts_require_approval: true })
    );
  });

  it('shows pre-shift work as on when the response omits the field, matching the backend default', async () => {
    renderPanel('general');
    const toggle = await screen.findByRole('switch', { name: /allow pre-shift work/i });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('turns pre-shift work off as a single-key patch', async () => {
    const user = userEvent.setup();
    renderPanel('general');
    const toggle = await screen.findByRole('switch', { name: /allow pre-shift work/i });

    await user.click(toggle);

    await waitFor(() => expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({ pre_shift_work_enabled: false }));
  });
});

describe('ShiftSettingsPanel signup window', () => {
  beforeEach(() => {
    mockUpdateFeatureSettings.mockReset();
    mockUpdateFeatureSettings.mockResolvedValue({
      platoons_enabled: false,
      max_hours_per_window: 0,
      hours_window_days: 7,
      auto_generate_enabled: false,
      auto_generate_weeks: 4,
      require_end_of_shift_checks: false,
      restrict_checkin_to_assigned: false,
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      enforce_evoc: true,
    });
    mockLoadShiftSettings.mockReset();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
  });

  const renderEligibility = () => renderPanel('eligibility');

  it('renders both window controls on the eligibility section', async () => {
    renderEligibility();

    expect(await screen.findByLabelText('Members can sign up until')).toBeInTheDocument();
    expect(screen.getByLabelText('Officers can add members until')).toBeInTheDocument();
  });

  it('saves the member lead time as a single-key patch', async () => {
    const user = userEvent.setup();
    renderEligibility();

    await user.selectOptions(await screen.findByLabelText('Members can sign up until'), '30');

    // A single key, so the backend's model_fields_set guard leaves every
    // sibling setting alone.
    await waitFor(() => expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({ signup_closes_minutes_before: 30 }));
  });

  it('saves a zero grace rather than dropping it as falsy', async () => {
    const user = userEvent.setup();
    renderEligibility();

    await user.selectOptions(await screen.findByLabelText('Officers can add members until'), '0');

    // 0 means "closes exactly at the start" and must survive the round trip;
    // it is the value a `||` would silently replace with the default.
    await waitFor(() => expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({ late_signup_grace_minutes: 0 }));
  });
});

// A response that omits the feature flags. The declared type says this cannot
// happen — every one of them is `boolean`, not `boolean | undefined` — but the
// type is an assertion about a wire format rather than a check of one, and the
// panel is what an officer reads a department's configuration off.
//
// Asserted here rather than left to the axe pass on purpose. axe caught these
// only because the E2E fixture happens to omit the fields; the day that fixture
// gains them, the pass goes green over a screen that still announces nothing.
describe('ShiftSettingsPanel switches with the flags absent from the response', () => {
  const SWITCH_NAMES = [
    'Platoon scheduling',
    'Automatic shift generation',
    'Require end-of-shift equipment checks',
    'Enforce EVOC for drivers',
    'Restrict check-in to assigned members',
    'Require approval for outside-department shifts',
  ];

  // `mockReset()` before each default, per CLAUDE.md: an unconsumed
  // `mockResolvedValueOnce` survives `vi.clearAllMocks()` and is handed out
  // ahead of a later `mockResolvedValue`, so a block that only sets the fallback
  // runs on whatever the previous test happened to queue. This block's whole
  // point is the *shape* of the feature response, which makes it precisely the
  // block that must not inherit somebody else's — and resetting also stops its
  // own `{}` leaking forward into a later one.
  beforeEach(() => {
    mockLoadShiftSettings.mockReset();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    vi.mocked(schedulingService.getFeatureSettings).mockReset();
    vi.mocked(schedulingService.getFeatureSettings).mockResolvedValue({} as unknown as SchedulingFeatureSettings);
  });

  it('names every switch and gives every switch a state', async () => {
    renderPanel('general');
    // The close-out card only renders once the feature response resolves.
    await screen.findByRole('switch', { name: 'Enforce EVOC for drivers' });

    for (const name of SWITCH_NAMES) {
      // `role="switch"` with no aria-checked is not announced as off — it is
      // announced with no state at all, while the track beside it paints a
      // confident "off" from the same undefined.
      expect(screen.getByRole('switch', { name })).toHaveAttribute('aria-checked', 'false');
    }
  });

  // Call tracking is a radio group rather than a switch: three mutually
  // exclusive modes, one of which (`off`) the old two-state toggle could not
  // reach at all. It needs the same guarantee the switches above get — the
  // group is named, and every option announces a state rather than none.
  it('names the call-tracking group and gives every mode a state', async () => {
    renderPanel('general');
    await screen.findByRole('switch', { name: 'Enforce EVOC for drivers' });

    const group = screen.getByRole('radiogroup', { name: 'How calls are recorded' });
    expect(group).toBeInTheDocument();
    for (const name of ['Log individual calls', 'Record a call count at close-out', /Don.t track calls/]) {
      expect(screen.getByRole('radio', { name })).toBeInTheDocument();
    }
  });

  it('can select off, which the old two-state toggle could not reach', async () => {
    // The whole point of the radio group. `off` was a valid, documented mode
    // with backend readers from the day call tracking shipped; the toggle it
    // replaced only ever flipped detailed <-> count_only, so a department
    // that records calls in an RMS had no way to say so.
    const user = userEvent.setup();
    mockUpdateFeatureSettings.mockReset();
    mockUpdateFeatureSettings.mockResolvedValue({
      call_tracking: { mode: 'off', call_types: [] },
    });
    renderPanel('general');
    await screen.findByRole('switch', { name: 'Enforce EVOC for drivers' });

    await user.click(screen.getByRole('radio', { name: /Don.t track calls/ }));

    await waitFor(() =>
      expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({
        call_tracking: { mode: 'off', call_types: [] },
      })
    );
  });

  it('reads an absent call_tracking setting as detailed, never off', async () => {
    // CLAUDE.md pitfall #19: absence means "what this department has always
    // done". Defaulting to `off` here would silently stop call logging for
    // every installation that has never opened this screen, and nobody
    // connects a missing year of call volume back to a deploy.
    renderPanel('general');
    await screen.findByRole('switch', { name: 'Enforce EVOC for drivers' });

    expect(screen.getByRole('radio', { name: 'Log individual calls' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Don.t track calls/ })).not.toBeChecked();
  });
});

describe('ShiftSettingsPanel call-tracking mode preserves the configured call types', () => {
  const TYPES = [
    { slug: 'fire', label: 'Fire', active: true },
    { slug: 'ems', label: 'EMS', active: true },
  ];

  beforeEach(() => {
    mockLoadShiftSettings.mockReset();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    vi.mocked(schedulingService.getFeatureSettings).mockReset();
    vi.mocked(schedulingService.getFeatureSettings).mockResolvedValue({
      enforce_evoc: true,
      call_tracking: { mode: 'count_only', call_types: TYPES },
    } as unknown as SchedulingFeatureSettings);
    mockUpdateFeatureSettings.mockReset();
    mockUpdateFeatureSettings.mockResolvedValue({
      call_tracking: { mode: 'off', call_types: TYPES },
    });
  });

  it('sends the existing type list back when switching to off', async () => {
    // The payload replaces the whole call_tracking object, so omitting the
    // list would wipe every type the department has named. Under `off` they
    // are inert rather than gone, and have to come back intact the moment
    // count-only is selected again.
    const user = userEvent.setup();
    renderPanel('general');
    await screen.findByRole('switch', { name: 'Enforce EVOC for drivers' });

    await user.click(screen.getByRole('radio', { name: /Don.t track calls/ }));

    await waitFor(() =>
      expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({
        call_tracking: { mode: 'off', call_types: TYPES },
      })
    );
  });

  // App-review SCH3-F4: only the labels were mirrored, so the call-type
  // pickers elsewhere kept the old list for the rest of the session.
  it('mirrors the saved type list into the store the pickers read', async () => {
    const saved = [...TYPES, { slug: 'rescue', label: 'Rescue', active: true }];
    mockUpdateFeatureSettings.mockResolvedValue({ call_tracking: { mode: 'off', call_types: saved } });
    mockStoreSetState.mockReset();
    const user = userEvent.setup();
    renderPanel('general');
    await screen.findByRole('switch', { name: 'Enforce EVOC for drivers' });

    await user.click(screen.getByRole('radio', { name: /Don.t track calls/ }));

    await waitFor(() => expect(mockStoreSetState).toHaveBeenCalledWith(expect.objectContaining({ callTypes: saved })));
  });
});

/**
 * A refused write says what the server said.
 *
 * Both settings endpoints refuse with a sentence naming the cause — a call
 * type a filed shift report still refers to, a list past the cap. Four
 * handlers here caught those with a bare `catch` and printed a fixed string,
 * which leaves an officer holding a refusal with nothing to act on and no way
 * to tell which value is blocking the save.
 */
describe('ShiftSettingsPanel when the server refuses a write', () => {
  const refusal = (detail: string) => ({ response: { status: 400, data: { detail } } });

  const BASE_FEATURE: SchedulingFeatureSettings = {
    platoons_enabled: false,
    max_hours_per_window: 0,
    hours_window_days: 7,
    auto_generate_enabled: false,
    auto_generate_weeks: 4,
    require_end_of_shift_checks: false,
    restrict_checkin_to_assigned: false,
    signup_closes_minutes_before: 0,
    late_signup_grace_minutes: 60,
    enforce_evoc: true,
  };

  beforeEach(() => {
    mockLoadShiftSettings.mockReset();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockSaveShiftSettings.mockReset();
    mockSaveShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockResetShiftSettings.mockReset();
    mockResetShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    mockUpdateFeatureSettings.mockReset();
    mockUpdateFeatureSettings.mockResolvedValue(BASE_FEATURE);
    vi.mocked(schedulingService.getFeatureSettings).mockReset();
    vi.mocked(schedulingService.getFeatureSettings).mockResolvedValue(BASE_FEATURE);
    vi.mocked(toast.error).mockReset();
  });

  afterEach(() => {
    vi.mocked(schedulingService.getFeatureSettings).mockReset();
    vi.mocked(schedulingService.getFeatureSettings).mockResolvedValue(BASE_FEATURE);
  });

  it('names the call type the server refused to drop', async () => {
    const user = userEvent.setup();
    const detail = 'Cannot delete a call type that history still refers to: Structure Fire';
    vi.mocked(schedulingService.getFeatureSettings).mockResolvedValue({
      ...BASE_FEATURE,
      call_tracking: {
        mode: 'detailed',
        call_types: [
          { slug: 'structure_fire', label: 'Structure Fire', active: true },
          { slug: 'ems', label: 'EMS', active: true },
        ],
      },
      // Empty on purpose. This is the stale snapshot the server exists to
      // re-check: the editor offers the delete precisely because the browser's
      // copy of `call_type_locked` predates the report that now names the type.
      call_type_locked: [],
      call_type_usage: {},
    });
    mockUpdateFeatureSettings.mockRejectedValue(refusal(detail));

    renderPanel('general');

    await user.click(await screen.findByRole('button', { name: 'Delete Structure Fire' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Save call types' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail));
  });

  it('reports why the platoon toggle was refused', async () => {
    const user = userEvent.setup();
    const detail = 'Platoon scheduling cannot be switched off while shifts are assigned to a platoon.';
    mockUpdateFeatureSettings.mockRejectedValue(refusal(detail));

    renderPanel('general');

    await user.click(await screen.findByRole('switch', { name: 'Platoon scheduling' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail));
  });

  it('reports why the Save Settings footer was refused', async () => {
    const user = userEvent.setup();
    const detail = 'A shift cannot default to longer than 24 hours.';
    mockSaveShiftSettings.mockRejectedValue(refusal(detail));

    renderPanel('general');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail));
  });

  it('reports why a reset to defaults was refused', async () => {
    const user = userEvent.setup();
    const detail = 'Default shift settings cannot be reset while a generation run is in progress.';
    mockResetShiftSettings.mockRejectedValue(refusal(detail));

    renderPanel('general');

    await user.click(await screen.findByRole('button', { name: 'Reset to defaults' }));
    await user.click(await screen.findByRole('button', { name: 'Reset settings' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail));
  });

  it('still falls back to a fixed string when the failure carries no message', async () => {
    const user = userEvent.setup();
    // A request that never got an answer has nothing to report but the action
    // that failed, so the fallback has to survive the change.
    mockSaveShiftSettings.mockRejectedValue(new Error(''));

    renderPanel('general');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to save settings'));
  });
});

describe('ShiftSettingsPanel — the typed-number cards (batch 24)', () => {
  const stored = {
    platoons_enabled: false,
    max_hours_per_window: 48,
    hours_window_days: 7,
    auto_generate_enabled: true,
    auto_generate_weeks: 4,
    require_end_of_shift_checks: false,
    restrict_checkin_to_assigned: false,
    signup_closes_minutes_before: 0,
    late_signup_grace_minutes: 60,
    enforce_evoc: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
    vi.mocked(schedulingService.getFeatureSettings).mockResolvedValue(stored);
    mockUpdateFeatureSettings.mockReset();
    mockUpdateFeatureSettings.mockImplementation((patch: Record<string, unknown>) =>
      Promise.resolve({ ...stored, ...patch })
    );
  });

  it('names a cleared hours limit on the field instead of saving it as 0, and saves the window', async () => {
    const user = userEvent.setup();
    renderPanel('general');

    const hours = await screen.findByLabelText('Hours limit');
    await waitFor(() => expect(hours).toHaveValue(48));
    await user.clear(hours);
    const days = screen.getByLabelText('Window (days)');
    await user.clear(days);
    await user.type(days, '14');
    await user.click(screen.getAllByRole('button', { name: 'Save' })[0] as HTMLElement);

    await waitFor(() => expect(mockUpdateFeatureSettings).toHaveBeenCalledWith({ hours_window_days: 14 }));
    expect(hours).toHaveAccessibleDescription('Enter a whole number from 0 to 336.');
    expect(hours).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('Saved, except the flagged setting');
  });

  it('refuses weeks ahead out of range on the field, sending nothing', async () => {
    const user = userEvent.setup();
    renderPanel('general');

    const weeks = await screen.findByLabelText('Weeks ahead');
    await user.clear(weeks);
    await user.type(weeks, '60');
    await user.click(screen.getAllByRole('button', { name: 'Save' })[1] as HTMLElement);

    expect(weeks).toHaveAccessibleDescription('Enter a whole number from 1 to 52.');
    expect(mockUpdateFeatureSettings).not.toHaveBeenCalled();
  });

  it('keeps a refusal no field answers for in the card, not in a toast', async () => {
    mockUpdateFeatureSettings.mockRejectedValue({ response: { status: 403, data: { detail: 'Not allowed.' } } });
    const user = userEvent.setup();
    renderPanel('general');

    const weeks = await screen.findByLabelText('Weeks ahead');
    await user.clear(weeks);
    await user.type(weeks, '6');
    await user.click(screen.getAllByRole('button', { name: 'Save' })[1] as HTMLElement);

    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed.');
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('ShiftSettingsPanel when the feature settings do not load', () => {
  const getFeatureSettings = vi.mocked(schedulingService.getFeatureSettings);

  beforeEach(() => {
    mockLoadShiftSettings.mockReset();
    mockLoadShiftSettings.mockResolvedValue({ ...DEFAULT_SETTINGS });
  });

  // Their cards were simply missing, with nothing to say so.
  it.each(['general', 'eligibility'] as SettingsTab[])('says so on %s, and loads on Try again', async (tab) => {
    const user = userEvent.setup();
    getFeatureSettings.mockRejectedValueOnce(new Error('offline'));
    renderPanel(tab);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
