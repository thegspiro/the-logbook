import { expect, test } from '@playwright/test';
import { json, mockApi } from './helpers';

test('an administrator sets up a new department without external integrations', async ({ page }) => {
  const department = 'Cedar Valley Fire Department';
  const fingerprint = 'cafe1234babe5678';
  let organizationCreated = false;
  let ownerCreated = false;
  let keyConfirmed = false;
  let complete = false;

  await mockApi(page);
  await page.route('**/health', (route) =>
    route.fulfill(json({ status: 'healthy', ready: true, checks: { database: 'connected', redis: 'connected' } }))
  );
  await page.route('**/api/v1/auth/branding', (route) => route.fulfill(json({ logo: null })));
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    route.fulfill(json({ items: [], completed_count: 0, total_count: 0, enabled_modules: [] }))
  );
  await page.route('**/api/v1/onboarding/**', (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname.replace('/api/v1/onboarding/', '');
    switch (`${request.method()} ${endpoint}`) {
      case 'GET status':
        return route.fulfill(
          json({
            needs_onboarding: !complete,
            organization_name: organizationCreated ? department : null,
            steps_completed: { admin_user: { completed: ownerCreated } },
          })
        );
      case 'POST start':
        return route.fulfill(json({ session_id: 'onboarding-e2e', csrf_token: 'csrf-e2e' }));
      case 'POST session/organization':
        expect(request.postDataJSON()).toMatchObject({
          name: department,
          mailing_address: { line1: '101 Cedar Lane', city: 'Richmond', state: 'VA', zip_code: '23219' },
        });
        organizationCreated = true;
        return route.fulfill(json({ organization_id: 'org-1' }));
      case 'POST system-owner':
        expect(request.postDataJSON()).toMatchObject({
          first_name: 'Casey',
          last_name: 'Morgan',
          username: 'casey-morgan',
          email: 'casey@example.org',
        });
        ownerCreated = true;
        return route.fulfill(json({ authenticated: true }, 201));
      case 'GET session/key-custody':
        return route.fulfill(json({ key_fingerprint: fingerprint, confirmed: keyConfirmed }));
      case 'POST session/key-custody':
        expect(request.postDataJSON()).toEqual({ key_fingerprint: fingerprint });
        keyConfirmed = true;
        return route.fulfill(json({ confirmed: true }));
      case 'POST session/modules':
      case 'POST session/positions':
      case 'POST session/stations':
      case 'POST session/apparatus':
      case 'POST session/it-team':
      case 'POST session/email':
      case 'POST session/file-storage':
      case 'POST session/auth':
      case 'POST session/department':
        return route.fulfill(json({ success: true }));
      case 'POST complete':
        expect(organizationCreated && ownerCreated && keyConfirmed).toBe(true);
        complete = true;
        return route.fulfill(json({ success: true }));
      default:
        return route.fulfill(json({ detail: `Unexpected onboarding request: ${endpoint}` }, 404));
    }
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Get Started' }).click();
  await page.getByRole('button', { name: 'Start setup' }).click();

  await test.step('Create the organization and its administrator', async () => {
    await page.getByLabel('Organization Name').fill(department);
    await page.getByLabel('Street Address').fill('101 Cedar Lane');
    await page.getByLabel(/^City/).fill('Richmond');
    await page.getByLabel(/^State\b/).selectOption('VA');
    await page.getByLabel('ZIP Code').fill('23219');
    await page.getByRole('button', { name: 'Continue to next step' }).click();

    await page.getByLabel('First Name').fill('Casey');
    await page.getByLabel('Last Name').fill('Morgan');
    await page.getByLabel('Username').fill('casey-morgan');
    await page.getByLabel('Email Address').fill('casey@example.org');
    await page.getByPlaceholder('Enter a strong password').fill('Garden!Trail56River');
    await page.getByPlaceholder('Re-enter your password').fill('Garden!Trail56River');
    await page.getByRole('button', { name: 'Create Account & Continue' }).click();
  });

  await test.step('Acknowledge the encryption-key backup before continuing', async () => {
    await expect(page.getByText(fingerprint, { exact: true })).toBeVisible();
    const confirm = page.getByRole('button', { name: 'Confirm and Continue' });
    await expect(confirm).toBeDisabled();
    await page.getByRole('checkbox', { name: /A copy of ENCRYPTION_KEY and ENCRYPTION_SALT/ }).check();
    await confirm.click();
  });

  await test.step('Keep the defaults, defer integrations and finish setup', async () => {
    await page.getByRole('button', { name: 'Continue to Ranks & Positions' }).click();
    await page.getByRole('button', { name: 'Continue to Stations' }).click();
    await page.getByRole('button', { name: 'Skip — one station only' }).click();
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(page.getByRole('heading', { name: 'IT & Backup Contacts', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.getByRole('button', { name: 'Select Skip for now' }).click();
    await page.getByRole('button', { name: 'Continue to next step' }).click();
    await page.getByRole('button', { name: /Configure Later/ }).click();
    await page.getByRole('button', { name: 'Continue to next step' }).click();
    await page.getByRole('button', { name: /Local Passwords/ }).click();
    await page.getByRole('button', { name: 'Continue to next step' }).click();
    await page.getByRole('button', { name: 'Left sidebar navigation layout' }).click();
    await page.getByRole('button', { name: 'Finish setup' }).click();

    await expect(page.getByRole('heading', { name: `${department} is set up` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Go to Department Setup' })).toBeVisible();
    expect(complete).toBe(true);
  });
});
