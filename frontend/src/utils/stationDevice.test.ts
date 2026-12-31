import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockLoadPage = vi.fn();
vi.mock('./browserNavigation', () => ({ loadPage: (...args: unknown[]) => mockLoadPage(...args) as unknown }));

import { setStationDevice } from '../modules/stations/setStationDevice';
import { isStationDevice, signedOutPath } from './stationDevice';

const inAnotherTab = (key: string | null, newValue: string | null) =>
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));

describe('stationDevice', () => {
  beforeEach(() => {
    mockLoadPage.mockReset();
    localStorage.clear();
    document.body.innerHTML = '<div id="root">Screening results for A. Member</div>';
  });

  it('sends a signed-out visitor to the station screen only on a station', () => {
    expect(signedOutPath()).toBe('/login');
    setStationDevice(true);
    expect(isStationDevice()).toBe(true);
    expect(signedOutPath()).toBe('/station');
    setStationDevice(false);
    expect(signedOutPath()).toBe('/login');
  });

  // Setup ends the session of whoever was using this browser, and their other
  // tabs would keep showing the records already open in them.
  it('clears a tab left open when another tab becomes a station', () => {
    inAnotherTab('station_device', '1');
    expect(document.body.textContent).toBe('');
    expect(mockLoadPage).toHaveBeenCalledWith('/station');
  });

  it('clears a tab left open when the member signs out in another at a station', () => {
    setStationDevice(true);
    inAnotherTab('has_session', null);
    expect(document.body.textContent).toBe('');
    expect(mockLoadPage).toHaveBeenCalledWith('/station');
  });

  it('leaves the tab alone for any other change', () => {
    inAnotherTab('station_device', null);
    inAnotherTab('has_session', '1');
    inAnotherTab('has_session', null);
    inAnotherTab(null, null);
    expect(document.body.textContent).toContain('Screening results');
    expect(mockLoadPage).not.toHaveBeenCalled();
  });
});
