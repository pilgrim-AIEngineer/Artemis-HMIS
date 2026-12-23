/**
 * Saving while the computer has lost the network (#28): the screen says so at once, keeps what was
 * typed and never sends the save later by itself. Synthetic data only.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { registerPatient, signIn, signInReady } from './helpers';

const OFFLINE = 'Cannot reach the server. Check the network, then try again.';
const OFFLINE_HI = 'सर्वर से संपर्क नहीं हो रहा है। नेटवर्क जाँचें, फिर दोबारा कोशिश करें।';
/** "Within 3 seconds" is the promise to the person at the counter. */
const SOON = { timeout: 3_000 };

/** Counts the calls of one procedure that reach the network. */
function countCalls(page: Page, procedure: string) {
  const calls = { n: 0 };
  page.on('response', (r) => {
    if (r.url().includes(procedure)) calls.n += 1;
  });
  return calls;
}

/** Presses the button with the network off and on again: `place` shows the message only until then. */
async function pressOfflineThenAgain(button: Locator, place: Locator) {
  const context = button.page().context();
  await expect(button).toBeVisible();
  await context.setOffline(true);
  await button.click();
  await expect(place.getByRole('alert')).toHaveText(OFFLINE, SOON);
  await context.setOffline(false);
  await button.click();
  await expect(place.getByRole('alert')).toHaveCount(0);
}

test('new user: message, form kept, nothing sent later', async ({ page, context }, info) => {
  const username = `e2e_off_${info.project.name}_${Date.now().toString(36)}`;
  const created = countCalls(page, 'admin.createUser');
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/users/new');
  await page.getByLabel('Full name').fill('Asha Kumari');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Temporary password').fill('first-pass-77');
  const save = page.getByRole('button', { name: 'Create user' });

  await context.setOffline(true);
  await save.click();
  await expect(page.locator('main').getByText(OFFLINE, { exact: true })).toBeVisible(SOON);
  await expect(save).toBeEnabled();

  // The other language cannot be fetched either: the page stays, with everything typed.
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  const headerMessage = page.getByRole('banner').getByRole('alert');
  await expect(headerMessage).toHaveText(OFFLINE, SOON);
  await expect(page.getByLabel('Full name')).toHaveValue('Asha Kumari');
  await expect(page.getByLabel('Username')).toHaveValue(username);
  await expect(page.getByLabel('Temporary password')).toHaveValue('first-pass-77');

  await context.setOffline(false);
  await expect(headerMessage).toHaveCount(0);
  await page.waitForTimeout(3_000); // a held-back save would go out as soon as the network is back
  expect(created.n).toBe(0);
  await save.click();
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Asha Kumari');
  expect(created.n).toBe(1);

  // Cancel at the new-password step signs out on the server, however late: it must not look done.
  await context.clearCookies();
  await signIn(page, { username }, 'first-pass-77');
  await expect(title).toHaveText('Choose a new password');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(1_000);
  await expect(title).toHaveText('Choose a new password');
  await context.setOffline(false);
  await expect(title).toHaveText('Sign in');
  await page.reload();
  await expect(page.locator('input[name="username"]')).toBeVisible();
});

test('sign-in page in Hindi: message, language buttons work', async ({ page, context }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('साइन इन करें');
  await page.locator('input[name="username"]').fill(E2E_USERS.reception.username);
  await page.locator('input[name="password"]').fill('anything-at-all');

  await context.setOffline(true);
  await page.locator('button[type="submit"]').click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(OFFLINE_HI, SOON);
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('banner').getByRole('alert')).toHaveText(OFFLINE_HI, SOON);
  await expect(page.locator('input[name="username"]')).toHaveValue(E2E_USERS.reception.username);
});

test('token and payment: again takes it once', async ({ page, context }, info) => {
  const desktop = info.project.name === 'desktop';
  const collected = countCalls(page, 'billing.collect');
  await signInReady(page, E2E_USERS.reception);
  await registerPatient(page, {
    first: desktop ? 'Lata' : 'Usha',
    last: 'Offlinetest',
    age: '31',
    mobile: desktop ? '9415280001' : '9415280002',
  });
  const patient = page.url();
  const visit = page.getByTestId('visit-created');
  const newVisit = async (doctor: RegExp, type: string) => {
    await page.goto(patient);
    await page.getByRole('link', { name: 'New visit' }).click();
    await page.getByRole('button', { name: doctor }).click();
    await page.getByRole('radio', { name: type }).check();
    await page.getByRole('button', { name: 'Save visit' }).click();
    await expect(visit).toBeVisible();
  };

  await newVisit(/Dr\. Rakesh Gupta/, 'ANC'); // no fee is set for this one: token by hand
  await pressOfflineThenAgain(visit.getByRole('button', { name: /give token/ }), visit);
  await expect(visit.getByText(/^Token\s*\d+$/)).toBeVisible();

  await newVisit(/Dr\. Sunita Verma/, 'New');
  await visit.getByTestId('visit-collect').click();
  await page.getByTestId('payment-dialog').getByTestId('pay-submit').click();
  await context.setOffline(true);
  const confirm = page.getByTestId('confirm-money-ok');
  await confirm.click();
  await expect(page.getByText(OFFLINE, { exact: true })).toBeVisible(SOON);
  await expect(confirm).toBeEnabled();

  await context.setOffline(false);
  await page.waitForTimeout(3_000);
  expect(collected.n).toBe(0);
  await confirm.click();
  await expect(visit.getByTestId('visit-paid')).toContainText(/Receipt RC\//);
  expect(collected.n).toBe(1);
  await visit.getByRole('link', { name: 'Open bill' }).click();
  await expect(page.getByRole('region', { name: 'Payments' }).getByRole('listitem')).toHaveCount(1);
});

test('admin screens: the message goes when pressing again worked', async ({ page }) => {
  await signInReady(page, E2E_USERS.admin);
  const dialog = page.getByRole('dialog');

  // Undo after removing a master record.
  await page.goto('/admin/masters/reason-codes');
  await page.getByRole('button', { name: 'Follow-up concession', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove…' }).click();
  await dialog.getByLabel('Reason for removing').fill('Not used here');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  const toast = page.getByRole('status').filter({ hasText: '"Follow-up concession" removed.' });
  await pressOfflineThenAgain(toast.getByRole('button', { name: 'Undo' }), toast);
  await expect(page.getByRole('row', { name: /Follow-up concession/ })).toBeVisible();

  // Removing a consultation rule of a doctor.
  await page.goto('/admin/masters/doctors');
  await page.getByRole('button', { name: 'Dr. Anita Mishra' }).click();
  const rules = page.getByRole('region', { name: 'Consultation fee and follow-up' });
  await rules.getByLabel('Service billed').selectOption({ index: 1 });
  await rules.getByRole('button', { name: 'Save rule' }).click();
  await rules.getByRole('button', { name: 'Remove…' }).click();
  await rules.getByLabel('Reason for removing').fill('Not billed here');
  await pressOfflineThenAgain(rules.getByRole('button', { name: 'Remove', exact: true }), rules);
  await expect(rules.getByRole('row')).toHaveCount(0);

  // Signing out a device of a user.
  await page.goto('/admin/users');
  await page.getByRole('link', { name: /E2E Admin/ }).click();
  const devices = page.getByRole('region', { name: 'Signed-in devices' });
  await pressOfflineThenAgain(devices.getByRole('button', { name: 'Sign out' }).first(), devices);
});

test('lock screen: PIN needs the server, the lock reaches it', async ({ page, context }) => {
  await signInReady(page, E2E_USERS.reception);
  const lock = page.getByRole('dialog', { name: 'Screen locked' });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(lock).toBeVisible();
  await page.keyboard.type(E2E_USERS.reception.pin);
  await page.keyboard.press('Enter');
  await expect(lock.getByText(OFFLINE, { exact: true })).toBeVisible(SOON);

  await Promise.all([
    page.waitForResponse((r) => r.url().includes('auth.lock') && r.ok()),
    context.setOffline(false),
  ]);
  await page.reload();
  await expect(lock).toBeVisible();
});

test('Switch user: drafts stay until the server signed out', async ({ page, context }) => {
  await signInReady(page, E2E_USERS.assistant);
  const draft = () => page.evaluate(() => localStorage.getItem('hmis.rx.draft.e2e-offline'));
  await page.evaluate(() => localStorage.setItem('hmis.rx.draft.e2e-offline', '{}'));
  const url = page.url();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Lock' }).click();
  const lock = page.getByRole('dialog', { name: 'Screen locked' });
  await lock.getByRole('button', { name: 'Switch user' }).click();
  await page.waitForTimeout(2_000);
  expect(page.url()).toBe(url);
  await expect(lock).toBeVisible();
  expect(await draft()).toBe('{}');

  await context.setOffline(false);
  await expect(page).toHaveURL(/\/login/);
  expect(await draft()).toBeNull();
});
