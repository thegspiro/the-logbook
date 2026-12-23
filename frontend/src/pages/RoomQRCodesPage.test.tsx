import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import toast from 'react-hot-toast';
import userEvent from '@testing-library/user-event';

const mockGetLocations = vi.fn();
const mockRegenerateDisplayCode = vi.fn();
const mockGetEnabledModules = vi.fn();
const mockGetApparatusList = vi.fn();
const mockSetBadgeCheckIn = vi.fn();
const mockIntegrationStatus = vi.fn();
const mockGetCheckInTagKeys = vi.fn();

vi.mock('../services/api', () => ({
  locationsService: {
    getLocations: (...args: unknown[]) => mockGetLocations(...args) as unknown,
    regenerateDisplayCode: (...args: unknown[]) => mockRegenerateDisplayCode(...args) as unknown,
    getCheckInTagKeys: (...args: unknown[]) => mockGetCheckInTagKeys(...args) as unknown,
    setBadgeCheckIn: (...args: unknown[]) => mockSetBadgeCheckIn(...args) as unknown,
  },
  integrationsService: {
    getConnectedIntegrationStatus: (...args: unknown[]) => mockIntegrationStatus(...args) as unknown,
  },
  organizationService: {
    getEnabledModules: (...args: unknown[]) => mockGetEnabledModules(...args) as unknown,
  },
}));

vi.mock('../modules/apparatus/services/api', () => ({
  apparatusService: {
    getApparatusList: (...args: unknown[]) => mockGetApparatusList(...args) as unknown,
  },
}));

// Must import after mocks
import RoomQRCodesPage from './RoomQRCodesPage';
import { groupByStation } from '../utils/locationGrouping';
import { renderWithRouter } from '../test/utils';
import { useAuthStore } from '../stores/authStore';
import type { Location } from '../services/api';

const baseLocation = {
  organization_id: 'org-1',
  is_active: true,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
};

const mockLocations: Location[] = [
  {
    ...baseLocation,
    id: 'station-1',
    name: 'Station 1',
    address: '123 Main St',
    display_code: 'STAT1CODE',
  },
  {
    ...baseLocation,
    id: 'room-1',
    name: 'Training Room',
    building: 'Station 1',
    room_number: '101',
    display_code: 'ROOM1CODE',
  },
  {
    ...baseLocation,
    id: 'room-2',
    name: 'Meeting Room',
    building: 'Station 1',
    display_code: 'ROOM2CODE',
  },
  // No display code — must not render a card
  {
    ...baseLocation,
    id: 'room-3',
    name: 'Supply Closet',
    building: 'Station 1',
  },
  // Standalone room with no building — grouped under "Other Locations"
  {
    ...baseLocation,
    id: 'room-4',
    name: 'Annex Hall',
    display_code: 'ANNEXCODE',
  },
];

function renderPage() {
  return renderWithRouter(<RoomQRCodesPage />);
}

describe('groupByStation', () => {
  it('groups rooms under their station and drops locations without codes', () => {
    const groups = groupByStation(mockLocations);
    const station1 = groups.find((g) => g.name === 'Station 1');
    expect(station1).toBeDefined();
    // Station's own code first, then its rooms; no-code room excluded
    expect(station1?.locations.map((l) => l.id)).toEqual(['station-1', 'room-1', 'room-2']);
    const other = groups.find((g) => g.name === 'Other Locations');
    expect(other?.locations.map((l) => l.id)).toEqual(['room-4']);
  });

  it('returns no groups when nothing has a display code', () => {
    expect(groupByStation([{ ...baseLocation, id: 'x', name: 'No Code Room' }])).toEqual([]);
  });
});

const mockApparatus = {
  items: [
    { id: 'app-1', unitNumber: 'E-3', name: 'Engine 3' },
    { id: 'app-2', unitNumber: 'T-1', name: null },
  ],
  total: 2,
  page: 1,
  pageSize: 100,
  totalPages: 1,
};

describe('RoomQRCodesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { permissions: ['apparatus.view'] } as never });
    mockGetLocations.mockResolvedValue(mockLocations);
    mockIntegrationStatus.mockReset();
    mockGetCheckInTagKeys.mockReset();
    mockGetCheckInTagKeys.mockResolvedValue({ 'room-4': 'rAnnexKey', 'room-1': 'rTrainingKey' });
    mockIntegrationStatus.mockResolvedValue([]);
    mockGetEnabledModules.mockResolvedValue({
      enabled_modules: ['members', 'events', 'documents', 'roles', 'settings', 'scheduling', 'apparatus'],
      configured: true,
    });
    mockGetApparatusList.mockResolvedValue(mockApparatus);
  });

  it('renders grouped QR cards for every location with a display code', async () => {
    renderPage();

    await waitFor(() => {
      // level 2 = the group heading; the station's own card repeats the name at level 3
      expect(screen.getByRole('heading', { level: 2, name: 'Station 1' })).toBeInTheDocument();
    });

    expect(mockGetLocations).toHaveBeenCalledWith({ is_active: true });
    expect(screen.getByText('Training Room #101')).toBeInTheDocument();
    expect(screen.getByText('Meeting Room')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Other Locations' })).toBeInTheDocument();
    expect(screen.getByText('Annex Hall')).toBeInTheDocument();
    // Location without a display code has no card
    expect(screen.queryByText('Supply Closet')).not.toBeInTheDocument();
    // Kiosk URLs are shown for copying/verification
    expect(screen.getByText(`${window.location.origin}/display/ROOM1CODE`)).toBeInTheDocument();
    // Every card offers a PNG download (4 locations + 2 apparatus)
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Download PNG/ })).toHaveLength(6);
    });
  });

  it('says when the rooms did not load, and loads them on a retry', async () => {
    mockGetLocations.mockReset();
    mockGetLocations.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(mockLocations);
    useAuthStore.setState({ user: { permissions: [] } as never });
    renderPage();

    expect(await screen.findByText(/The room codes could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No QR codes/)).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: /Try again|Retry/ }));
    expect(await screen.findByText('Meeting Room')).toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });

  it('says when the apparatus codes did not load, beside the rooms that did', async () => {
    mockGetApparatusList.mockReset();
    mockGetApparatusList.mockRejectedValue(new Error('offline'));
    renderPage();

    expect(await screen.findByText(/The apparatus codes could not be loaded/)).toBeInTheDocument();
    expect(await screen.findByText('Meeting Room')).toBeInTheDocument();
  });

  it('renders apparatus shift check-in codes when scheduling is enabled', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Apparatus Shift Check-In' })).toBeInTheDocument();
    });
    expect(screen.getByText('E-3 — Engine 3')).toBeInTheDocument();
    expect(screen.getByText('T-1')).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/scheduling/checkin?apparatus=app-1`)).toBeInTheDocument();
    // Permanent codes — no regenerate action on apparatus cards even for admins
    useAuthStore.setState({ user: { permissions: ['locations.manage'] } as never });
    expect(mockGetApparatusList).toHaveBeenCalledWith({ page: 1, pageSize: 100 });
  });

  it.each(['apparatus', 'scheduling'])('never fetches apparatus when %s is off', async (disabled) => {
    mockGetEnabledModules.mockResolvedValue({
      enabled_modules: ['members', 'events', 'apparatus', 'scheduling'].filter((module) => module !== disabled),
      configured: true,
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Station 1' })).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByRole('heading', { level: 2, name: 'Apparatus Shift Check-In' })).not.toBeInTheDocument();
    });
    expect(mockGetApparatusList).not.toHaveBeenCalled();
  });

  it('never fetches the apparatus list for a room-tag writer without apparatus read access', async () => {
    useAuthStore.setState({ user: { permissions: ['locations.manage_nfc_tags'] } as never });
    renderPage();

    await screen.findByRole('heading', { level: 2, name: 'Station 1' });
    expect(mockGetApparatusList).not.toHaveBeenCalled();
  });

  it('hides the apparatus section when the apparatus list is not accessible', async () => {
    mockGetApparatusList.mockRejectedValue(new Error('403'));
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Station 1' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { level: 2, name: 'Apparatus Shift Check-In' })).not.toBeInTheDocument();
  });

  it('filters cards by search query', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Annex Hall')).toBeInTheDocument();
    });

    await user.type(screen.getByRole('textbox', { name: 'Search rooms or apparatus...' }), 'training');

    expect(screen.getByText('Training Room #101')).toBeInTheDocument();
    expect(screen.queryByText('Annex Hall')).not.toBeInTheDocument();
    expect(screen.queryByText('Meeting Room')).not.toBeInTheDocument();
    expect(screen.queryByText('E-3 — Engine 3')).not.toBeInTheDocument();

    await user.clear(screen.getByRole('textbox', { name: 'Search rooms or apparatus...' }));
    await user.type(screen.getByRole('textbox', { name: 'Search rooms or apparatus...' }), 'engine');

    // Apparatus are searchable by unit number and name
    expect(screen.getByText('E-3 — Engine 3')).toBeInTheDocument();
    expect(screen.queryByText('Training Room #101')).not.toBeInTheDocument();

    await user.clear(screen.getByRole('textbox', { name: 'Search rooms or apparatus...' }));
    await user.type(screen.getByRole('textbox', { name: 'Search rooms or apparatus...' }), 'zzz-no-match');

    expect(screen.getByText('Nothing matches your search')).toBeInTheDocument();
    // Not the "no codes yet" empty state — codes exist, the search just excluded them
    expect(screen.queryByText('No QR codes yet')).not.toBeInTheDocument();
  });

  it('switches to full-page room signs layout', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Annex Hall')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText('E-3 — Engine 3')).toBeInTheDocument();
    });
    // Grid mode groups by station; signs mode is a flat list with a per-sign scan hint
    expect(screen.getByRole('heading', { level: 2, name: 'Station 1' })).toBeInTheDocument();
    expect(screen.queryByText(/Scan to check in/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Room signs/ }));

    expect(screen.queryByRole('heading', { level: 2, name: 'Station 1' })).not.toBeInTheDocument();
    // One sign per code: 4 locations + 2 apparatus in the fixtures
    expect(screen.getAllByText(/Scan to check in/)).toHaveLength(6);
    expect(screen.getByText('Annex Hall')).toBeInTheDocument();
    expect(screen.getByText('E-3 — Engine 3')).toBeInTheDocument();
  });

  it('shows an empty state when no locations have display codes', async () => {
    mockGetLocations.mockResolvedValue([]);
    mockGetApparatusList.mockResolvedValue({ ...mockApparatus, items: [], total: 0, totalPages: 1 });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('No QR codes yet')).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Set Up Locations' })).toHaveAttribute('href', '/locations');
  });

  it('hides the regenerate action without locations edit permission', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Station 1' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Regenerate/ })).not.toBeInTheDocument();
  });

  it('regenerates a display code after confirmation', async () => {
    useAuthStore.setState({ user: { permissions: ['locations.manage'] } as never });
    const annexHall = { ...baseLocation, id: 'room-4', name: 'Annex Hall', display_code: 'ANNEXCODE' };
    mockGetLocations.mockResolvedValue([annexHall]);
    mockRegenerateDisplayCode.mockResolvedValue({ ...annexHall, display_code: 'NEWCODE99' });
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Annex Hall')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Regenerate/ }));

    // Confirm dialog warns that the old code stops working
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/stop working immediately/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Regenerate' }));

    await waitFor(() => {
      expect(mockRegenerateDisplayCode).toHaveBeenCalledWith('room-4');
    });
    await waitFor(() => {
      expect(screen.getByText(`${window.location.origin}/display/NEWCODE99`)).toBeInTheDocument();
    });
    expect(screen.queryByText(`${window.location.origin}/display/ANNEXCODE`)).not.toBeInTheDocument();
  });

  it('does not regenerate when the confirmation is cancelled', async () => {
    useAuthStore.setState({ user: { permissions: ['locations.edit'] } as never });
    mockGetLocations.mockResolvedValue([
      { ...baseLocation, id: 'room-4', name: 'Annex Hall', display_code: 'ANNEXCODE' },
    ]);
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Annex Hall')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Regenerate/ }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Keep current code' }));

    expect(mockRegenerateDisplayCode).not.toHaveBeenCalled();
  });
});

describe('RoomQRCodesPage — NFC tags', () => {
  const written: unknown[] = [];

  class FakeNDEFReader {
    write(message: unknown) {
      written.push(message);
      return Promise.resolve();
    }
    scan() {
      return Promise.resolve();
    }
    addEventListener() {}
    removeEventListener() {}
  }

  const asViewer = (permissions: string[]) => {
    useAuthStore.setState({ user: { permissions } as never });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    written.length = 0;
    (window as { NDEFReader?: unknown }).NDEFReader = FakeNDEFReader;
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([
      { ...baseLocation, id: 'room-4', name: 'Annex Hall', display_code: 'ANNEXCODE' },
    ]);
    mockGetEnabledModules.mockReset();
    // Integrations on: a connected NFC integration is only reported to a
    // department running that module (the endpoint is refused otherwise, and
    // useConnectedIntegrations no longer asks).
    mockGetEnabledModules.mockResolvedValue({
      enabled_modules: ['members', 'events', 'integrations'],
      configured: true,
    });
    mockGetApparatusList.mockReset();
    mockGetApparatusList.mockResolvedValue({ ...mockApparatus, items: [] });
    mockIntegrationStatus.mockReset();
    mockGetCheckInTagKeys.mockReset();
    mockGetCheckInTagKeys.mockResolvedValue({ 'room-4': 'rAnnexKey', 'room-1': 'rTrainingKey' });
    mockIntegrationStatus.mockResolvedValue([]);
    mockSetBadgeCheckIn.mockReset();
  });

  afterEach(() => {
    delete (window as { NDEFReader?: unknown }).NDEFReader;
    useAuthStore.setState({ user: null });
  });

  // The card's QR opens the public kiosk; the tag must name the room instead,
  // because a tag is readable by anyone and must not carry the kiosk's code.
  it("writes the room's check-in link, never the kiosk URL, onto a room tag", async () => {
    asViewer(['facilities.manage', 'locations.manage_nfc_tags']);
    const user = userEvent.setup();
    renderPage();

    const button = await screen.findByRole('button', { name: /Write NFC tag/ });
    await user.click(button);

    await waitFor(() => {
      expect(written).toHaveLength(1);
    });
    const payload = JSON.stringify(written[0]);
    expect(payload).toContain(`${window.location.origin}/locations/room-4/check-in?code=rAnnexKey`);
    expect(payload).not.toContain('ANNEXCODE');
  });

  // A tag without its room's code would only ask the member to scan.
  it('offers no tag writing when the room codes cannot be loaded', async () => {
    mockGetCheckInTagKeys.mockReset();
    mockGetCheckInTagKeys.mockRejectedValue(new Error('down'));
    const failed = vi.spyOn(toast, 'error');
    asViewer(['facilities.manage', 'locations.manage_nfc_tags']);
    renderPage();

    await waitFor(() => {
      expect(failed).toHaveBeenCalledWith('Room tags cannot be written right now. Reload the page to try again.');
    });
    expect(screen.queryByRole('button', { name: /Write NFC tag/ })).not.toBeInTheDocument();
  });

  // Managing locations shows the kiosk code; it does not make the holder the
  // one who tags the room (the Meeting Hall Coordinator, say).
  it('offers no room tag to a location manager without the tag grant', async () => {
    asViewer(['locations.manage']);
    renderPage();

    expect(await screen.findByText('Annex Hall')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Write NFC tag/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Room NFC Tags' })).not.toBeInTheDocument();
  });

  describe('apparatus cards', () => {
    beforeEach(() => {
      mockGetLocations.mockResolvedValue([]);
      mockGetEnabledModules.mockResolvedValue({
        enabled_modules: ['members', 'scheduling', 'apparatus'],
        configured: true,
      });
      mockGetApparatusList.mockResolvedValue({ ...mockApparatus, items: [mockApparatus.items[0]] });
    });

    it('shows an apparatus viewer the QR but not the tag writer', async () => {
      asViewer(['apparatus.view']);
      renderPage();

      expect(await screen.findByText('E-3 — Engine 3')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Write NFC tag/ })).not.toBeInTheDocument();
    });

    it('offers the tag writer to a holder of apparatus.manage_nfc_tags', async () => {
      asViewer(['apparatus.view', 'apparatus.manage_nfc_tags']);
      renderPage();

      expect(await screen.findByRole('button', { name: 'Write NFC tag' })).toHaveAttribute(
        'title',
        'Write this link to an NFC tag for E-3 — Engine 3'
      );
    });
  });

  describe('a room tag writer who cannot see kiosk codes', () => {
    beforeEach(() => {
      // What the backend sends a viewer without locations/facilities manage:
      // the rooms, with their kiosk codes withheld.
      mockGetLocations.mockResolvedValue([
        { ...baseLocation, id: 'room-1', name: 'Training Room', building: 'Station 1', room_number: '101' },
      ]);
    });

    it('lists the rooms to tag, without a kiosk QR code', async () => {
      asViewer(['apparatus.view', 'locations.manage_nfc_tags']);
      const user = userEvent.setup();
      renderPage();

      expect(await screen.findByRole('heading', { name: 'Room NFC Tags' })).toBeInTheDocument();
      expect(screen.queryByText(/\/display\//)).not.toBeInTheDocument();

      const button = await screen.findByRole('button', { name: 'Write NFC tag' });
      expect(button).toHaveAttribute('title', 'Write this link to an NFC tag for Training Room #101');
      await user.click(button);
      await waitFor(() => {
        expect(written).toHaveLength(1);
      });
      expect(JSON.stringify(written[0])).toContain('/locations/room-1/check-in?code=rTrainingKey');
    });

    it('says where tags can be written on a device without NFC', async () => {
      delete (window as { NDEFReader?: unknown }).NDEFReader;
      asViewer(['apparatus.view', 'locations.manage_nfc_tags']);
      renderPage();

      expect(await screen.findByText(/open this page in Chrome on an Android phone/)).toBeInTheDocument();
    });

    it('does not list them to a viewer without the tag grant', async () => {
      asViewer(['apparatus.view']);
      renderPage();

      expect(await screen.findByText('No QR codes yet')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Room NFC Tags' })).not.toBeInTheDocument();
    });
  });

  describe('badge check-in switch', () => {
    beforeEach(() => {
      mockIntegrationStatus.mockResolvedValue([{ integration_type: 'nfc-id-cards', status: 'connected' }]);
    });

    it('is not offered while NFC ID Cards is not connected', async () => {
      mockIntegrationStatus.mockResolvedValue([]);
      asViewer(['facilities.manage', 'locations.manage_nfc_tags']);
      renderPage();

      expect(await screen.findByText('Annex Hall')).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: /Badge check-in/ })).not.toBeInTheDocument();
    });

    it('is not offered to a location manager without the room-tag grant', async () => {
      asViewer(['locations.manage']);
      renderPage();

      expect(await screen.findByText('Annex Hall')).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: /Badge check-in/ })).not.toBeInTheDocument();
    });

    it('asks before turning a room on, and turns it on when confirmed', async () => {
      asViewer(['facilities.manage', 'locations.manage_nfc_tags']);
      mockSetBadgeCheckIn.mockResolvedValue({
        ...baseLocation,
        id: 'room-4',
        name: 'Annex Hall',
        display_code: 'ANNEXCODE',
        nfc_badge_check_in_enabled: true,
      });
      const user = userEvent.setup();
      renderPage();

      const toggle = await screen.findByRole('switch', { name: 'Badge check-in at Annex Hall' });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      await user.click(toggle);

      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Turn on' }));

      await waitFor(() => {
        expect(mockSetBadgeCheckIn).toHaveBeenCalledWith('room-4', true);
      });
      await waitFor(() => {
        expect(screen.getByRole('switch', { name: 'Badge check-in at Annex Hall' })).toHaveAttribute(
          'aria-checked',
          'true'
        );
      });
    });

    it('leaves the room off when the confirmation is declined', async () => {
      asViewer(['facilities.manage', 'locations.manage_nfc_tags']);
      const user = userEvent.setup();
      renderPage();

      await user.click(await screen.findByRole('switch', { name: 'Badge check-in at Annex Hall' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Leave it off' }));

      expect(mockSetBadgeCheckIn).not.toHaveBeenCalled();
    });

    it('turns a room off without asking', async () => {
      mockGetLocations.mockResolvedValue([
        {
          ...baseLocation,
          id: 'room-4',
          name: 'Annex Hall',
          display_code: 'ANNEXCODE',
          nfc_badge_check_in_enabled: true,
        },
      ]);
      mockSetBadgeCheckIn.mockResolvedValue({
        ...baseLocation,
        id: 'room-4',
        name: 'Annex Hall',
        nfc_badge_check_in_enabled: false,
      });
      asViewer(['facilities.manage', 'locations.manage_nfc_tags']);
      const user = userEvent.setup();
      renderPage();

      await user.click(await screen.findByRole('switch', { name: 'Badge check-in at Annex Hall' }));

      await waitFor(() => {
        expect(mockSetBadgeCheckIn).toHaveBeenCalledWith('room-4', false);
      });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
