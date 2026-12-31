import { describe, it, expect } from 'vitest';
import { BREADCRUMB_ROUTES } from '../components/ux/breadcrumbRoutes';
import {
  EVENTS_ADMIN_PATH,
  EVENTS_ADMIN_TITLE,
  EVENTS_ADMIN_AREAS,
  EVENTS_ADMIN_TABS,
  eventsAdminAreasFor,
  resolveEventsAdminLocation,
} from './eventsAdminTabs';

describe('Events admin areas', () => {
  it('files every tab under exactly one area', () => {
    const filed = EVENTS_ADMIN_AREAS.flatMap((area) => area.destinations.map((destination) => destination.id));
    expect([...filed].sort()).toEqual(EVENTS_ADMIN_TABS.map((tab) => tab.id).sort());
    expect(new Set(filed).size).toBe(filed.length);
  });

  it('keeps Settings last', () => {
    expect(EVENTS_ADMIN_AREAS[EVENTS_ADMIN_AREAS.length - 1]?.id).toBe('settings');
  });

  it.each([
    ['create', 'events'],
    ['past_events', 'events'],
    ['requests', 'outreach'],
    ['community', 'outreach'],
    ['apparatus_events', 'outreach'],
    ['analytics', 'check_ins'],
    ['card_checkins', 'check_ins'],
    ['signup_reviews', 'check_ins'],
    ['settings', 'settings'],
  ])('resolves ?tab=%s to the %s area', (tab, area) => {
    const location = resolveEventsAdminLocation(tab);
    expect(location.tab).toBe(tab);
    expect(location.area.id).toBe(area);
  });

  it.each([null, '', 'unknown'])('opens Create Event for a tab of %p', (tab) => {
    const location = resolveEventsAdminLocation(tab);
    expect(location.tab).toBe('create');
    expect(location.area.id).toBe('events');
  });

  it('leaves QR Code Analytics out without analytics.view', () => {
    const tabs = (held: string[]) =>
      eventsAdminAreasFor((p) => held.includes(p)).flatMap((area) => area.destinations.map((d) => d.id));
    expect(tabs(['analytics.view'])).toContain('analytics');
    expect(tabs([])).not.toContain('analytics');
  });

  describe('youth firesetter cases', () => {
    const outreach = (areas: ReturnType<typeof eventsAdminAreasFor>) =>
      areas.find((area) => area.id === 'outreach')?.destinations.map((d) => d.id) ?? [];

    it('are offered only to a holder of youth_firesetter.manage', () => {
      expect(outreach(eventsAdminAreasFor((p) => p === 'youth_firesetter.manage'))).toContain('youth_firesetter');
      expect(outreach(eventsAdminAreasFor(() => false))).not.toContain('youth_firesetter');
    });

    it('open Create Event, not the cases, for someone who cannot see them', () => {
      const withoutIt = eventsAdminAreasFor(() => false);
      expect(resolveEventsAdminLocation('youth_firesetter', withoutIt).tab).toBe('create');
      const withIt = eventsAdminAreasFor(() => true);
      const location = resolveEventsAdminLocation('youth_firesetter', withIt);
      expect([location.tab, location.area.id]).toEqual(['youth_firesetter', 'outreach']);
    });
  });
});

describe('Events Administration header', () => {
  it('names the hub the way its breadcrumb does', () => {
    // The outreach request page draws the hub's header from these constants;
    // breadcrumbRoutes.test.ts holds the hub's own literal title to this label.
    expect(EVENTS_ADMIN_TITLE).toBe(BREADCRUMB_ROUTES[EVENTS_ADMIN_PATH]?.label);
  });
});

describe('at a shared station', () => {
  it('leaves out Settings and setting events up, and opens Past Events for a link to either', () => {
    const areas = eventsAdminAreasFor(() => true, true);
    expect(areas.map((area) => area.id)).toEqual(['events', 'outreach', 'check_ins']);
    expect(areas[0]?.destinations.map((tab) => tab.id)).toEqual(['past_events']);
    for (const closed of ['settings', 'create', null]) {
      expect(resolveEventsAdminLocation(closed, areas).tab).toBe('past_events');
    }
  });

  it('leaves out the community’s requests, which carry their contact details', () => {
    const outreach = eventsAdminAreasFor(() => true, true).find((area) => area.id === 'outreach');
    expect(outreach?.destinations.map((tab) => tab.id)).toEqual(['crr_activities', 'youth_firesetter', 'community']);
  });

  it('leaves out imported sign-ups, which record hours for a member, and the history of card taps', () => {
    const checkIns = eventsAdminAreasFor(() => true, true).find((area) => area.id === 'check_ins');
    expect(checkIns?.destinations.map((tab) => tab.id)).toEqual(['analytics']);
  });

  it('leaves out an area with no page left in it', () => {
    const areas = eventsAdminAreasFor((permission) => permission !== 'analytics.view', true);
    expect(areas.map((area) => area.id)).toEqual(['events', 'outreach']);
  });
});
