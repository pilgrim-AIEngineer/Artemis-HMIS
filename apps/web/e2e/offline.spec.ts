/**
 * Saving while the computer has lost the network (#28): the screen says so at once, keeps what was
 * typed and never sends the save later by itself. Synthetic data only.
 */
import { expect, test, type Page } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { registerPatient, signInReady } from './helpers';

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

test('new user: says there is no connection, keeps the form, sends nothing later', async ({
  page,
  context,
}, info) => {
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
  await expect(page.getByRole('banner').getByRole('alert')).toHaveText(OFFLINE, SOON);
  await expect(page.getByLabel('Full name')).toHaveValue('Asha Kumari');
  await expect(page.getByLabel('Username')).toHaveValue(username);
  await expect(page.getByLabel('Temporary password')).toHaveValue('first-pass-77');

  await context.setOffline(false);
  await page.waitForTimeout(3_000); // a held-back save would go out as soon as the network is back
  expect(created.n).toBe(0);
  await save.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Asha Kumari');
  expect(created.n).toBe(1);

  // A refusal by the server still shows its own reason.
  await page.goto('/admin/users/new');
  await page.getByLabel('Full name').fill('Asha Kumari');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Temporary password').fill('first-pass-77');
  await save.click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'This username is already used. Choose another.',
  );
});

test('sign-in page in Hindi: plain message, and the language buttons do not break the page', async ({
  page,
  context,
}) => {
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

test('payment and queue: the open box says so, and confirming again takes the money once', async ({
  page,
  context,
}, info) => {
  const desktop = info.project.name === 'desktop';
  const collected = countCalls(page, 'billing.collect');
  await signInReady(page, E2E_USERS.reception);
  await registerPatient(page, {
    first: desktop ? 'Lata' : 'Usha',
    last: 'Offlinetest',
    age: '31',
    mobile: desktop ? '9415280001' : '9415280002',
  });
  await page.getByRole('link', { name: 'New visit' }).click();
  await page.getByRole('button', { name: /Dr\. Sunita Verma/ }).click();
  await page.getByRole('button', { name: 'Save visit' }).click();
  const visit = page.getByTestId('visit-created');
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

  // Queue: the message is inside the open dialog, not on the board hidden behind it.
  await page.goto('/reception/queue');
  const card = page.getByRole('listitem').filter({ hasText: 'Offlinetest' });
  await card.getByRole('button', { name: 'No-show' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Went home');
  await context.setOffline(true);
  await dialog.getByRole('button', { name: 'No-show' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(OFFLINE, SOON);
  await expect(dialog.getByRole('textbox')).toHaveValue('Went home');
  await context.setOffline(false);
  await dialog.getByRole('button', { name: 'No-show' }).click();
  await expect(dialog).toHaveCount(0);
});

test('masters: a failed Undo says so and can be pressed again', async ({ page, context }, info) => {
  const name = `Offline ${info.project.name}`;
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/masters/departments');
  await page.getByRole('button', { name: 'New department' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Code', { exact: true }).fill(`off_${info.project.name}`);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name, exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove…' }).click();
  await dialog.getByLabel('Reason for removing').fill('Not offered here');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();

  const toast = page.getByRole('status').filter({ hasText: `"${name}" removed.` });
  await expect(toast).toBeVisible();
  await context.setOffline(true);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast.getByRole('alert')).toHaveText(OFFLINE, SOON);
  await context.setOffline(false);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
});

test('lock screen: the PIN needs the server, and a lock made offline still reaches it', async ({
  page,
  context,
}) => {
  await signInReady(page, E2E_USERS.reception);
  const lock = page.getByRole('dialog', { name: 'Screen locked' });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(lock).toBeVisible();
  await page.keyboard.type(E2E_USERS.reception.pin);
  await page.keyboard.press('Enter');
  await expect(lock.getByText(OFFLINE, { exact: true })).toBeVisible(SOON);
  await expect(lock).toBeVisible();

  await Promise.all([
    page.waitForResponse((r) => r.url().includes('auth.lock') && r.ok()),
    context.setOffline(false),
  ]);
  await page.reload();
  await expect(lock).toBeVisible();
  await page.keyboard.type(E2E_USERS.reception.pin);
  await page.keyboard.press('Enter');
  await expect(lock).toBeHidden();
});

test('Switch user while offline: drafts and the page stay until the server has signed out', async ({
  page,
  context,
}) => {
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

test('sessions: Revoke says there is no connection', async ({ page, context }) => {
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/users');
  await page.getByRole('link', { name: /E2E Admin/ }).click();
  const sessions = page.getByRole('region', { name: 'Signed-in devices' });
  const revoke = sessions.getByRole('button', { name: 'Sign out' }).first();
  await expect(revoke).toBeVisible();
  await context.setOffline(true);
  await revoke.click();
  await expect(sessions.getByRole('alert')).toHaveText(OFFLINE, SOON);
  await expect(revoke).toBeEnabled();
});
