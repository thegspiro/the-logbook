import { describe, expect, it } from 'vitest';
import { canOpenAdministrationSection, hasAdministrationAccess } from './adminNavigation';

const checkerFor =
  (...permissions: string[]) =>
  (permission: string) =>
    permissions.includes(permission);

describe('hasAdministrationAccess', () => {
  it('does not treat the regular-member forms.view permission as administrative', () => {
    expect(hasAdministrationAccess(checkerFor('forms.view'))).toBe(false);
  });

  it.each([
    'forms.manage',
    'members.confirm_clearance',
    'reports.view',
    'settings.manage',
    'users.view_consents',
    'users.edit',
  ])('recognizes %s as administrative access', (permission) => {
    expect(hasAdministrationAccess(checkerFor(permission))).toBe(true);
  });

  // Evaluation setup is reached from the Evaluations entry every member has,
  // so these grants alone would open an Administration heading with nothing
  // under it.
  it.each(['evaluations.configure', 'evaluations.manage'])(
    'does not treat %s alone as administrative',
    (permission) => {
      expect(hasAdministrationAccess(checkerFor(permission))).toBe(false);
    }
  );
});

describe('canOpenAdministrationSection', () => {
  it.each(['integrations.manage', 'integrations.mcp_keys'])('opens for %s only when Integrations is on', (grant) => {
    const checkPermission = checkerFor(grant);
    expect(canOpenAdministrationSection(checkPermission, { integrationsOn: true })).toBe(true);
    expect(canOpenAdministrationSection(checkPermission, { integrationsOn: false })).toBe(false);
  });

  it('opens for users.view alone (the member ID scanner lives in the section)', () => {
    expect(hasAdministrationAccess(checkerFor('users.view'))).toBe(false);
    expect(canOpenAdministrationSection(checkerFor('users.view'))).toBe(true);
  });

  it('opens for any administrative permission', () => {
    expect(canOpenAdministrationSection(checkerFor('settings.manage'))).toBe(true);
  });

  it('opens for the checklist officer, whose console is administered inside it', () => {
    // The equipment-check console is reached only through the Inventory
    // Administration hub. Without this grant here the section never renders,
    // so the hub's own entry -- however it is gated -- is never built, and the
    // officer's only route to their console is a typed URL.
    expect(canOpenAdministrationSection(checkerFor('inventory.check_manage'))).toBe(true);
  });

  it('opens for members.check_in only while the Check-In Station row exists', () => {
    // members.check_in is not administrative, and the station row is built
    // only when NFC ID cards are connected; without it the section would open
    // onto nothing.
    expect(hasAdministrationAccess(checkerFor('members.check_in'))).toBe(false);
    expect(canOpenAdministrationSection(checkerFor('members.check_in'), { checkInStationOn: true })).toBe(true);
    expect(canOpenAdministrationSection(checkerFor('members.check_in'), { checkInStationOn: false })).toBe(false);
    expect(canOpenAdministrationSection(checkerFor('members.check_in'))).toBe(false);
  });

  it('opens for members.manage_id_cards only while the ID Cards row exists', () => {
    expect(hasAdministrationAccess(checkerFor('members.manage_id_cards'))).toBe(false);
    expect(canOpenAdministrationSection(checkerFor('members.manage_id_cards'), { checkInStationOn: true })).toBe(true);
    expect(canOpenAdministrationSection(checkerFor('members.manage_id_cards'), { checkInStationOn: false })).toBe(
      false
    );
  });

  it.each([
    ['finance.approve', 'financeOn'],
    ['fundraising.view', 'grantsOn'],
    ['links.view', 'linksOn'],
  ] as const)('opens for %s only while its module is on', (permission, option) => {
    expect(canOpenAdministrationSection(checkerFor(permission), { [option]: true })).toBe(true);
    expect(canOpenAdministrationSection(checkerFor(permission), { [option]: false })).toBe(false);
  });

  it('opens for the legal documents grants, which no module gates', () => {
    expect(canOpenAdministrationSection(checkerFor('legal.propose'))).toBe(true);
  });

  it('stays shut for a member who only raises finance requests', () => {
    expect(canOpenAdministrationSection(checkerFor('finance.request'), { financeOn: true })).toBe(false);
  });

  it('stays closed with no relevant grants', () => {
    expect(canOpenAdministrationSection(checkerFor('forms.view'))).toBe(false);
    expect(canOpenAdministrationSection(checkerFor())).toBe(false);
  });
});
