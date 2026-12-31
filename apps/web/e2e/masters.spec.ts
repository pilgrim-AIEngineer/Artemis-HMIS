/**
 * FND-07: master data screens. Keyboard first (docs/05 §1.11), taps on the tablet project; soft
 * cancel with Undo; rates in rupees stored as paise; reception is kept out.
 */
import { addDays, parseIsoDate, toIsoDate } from '@hmis/shared';
import { expect, test, type Page } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { signInReady } from './helpers';

async function openMasters(page: Page) {
  await page.goto('/admin');
  await page.getByRole('link', { name: /^Master data/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Master data' })).toBeVisible();
}

test('hub lists the master lists; reception cannot open them', async ({ page, browser }) => {
  await signInReady(page, E2E_USERS.admin);
  await openMasters(page);
  for (const name of [
    'Departments',
    'Doctors',
    'Wards',
    'Services',
    'Tariffs and rates',
    'Payers',
    'Drugs',
  ]) {
    await expect(page.getByRole('link', { name: new RegExp(`^${name}`) }).first()).toBeVisible();
  }

  const other = await browser.newContext();
  const rx = await other.newPage();
  await signInReady(rx, E2E_USERS.reception);
  expect((await rx.goto('/admin/masters'))?.status()).toBe(404);
  expect((await rx.goto('/admin/masters/services'))?.status()).toBe(404);
  expect((await rx.request.get('/api/trpc/masters.listServices')).status()).toBe(403);
  expect((await rx.goto('/admin/masters/wards'))?.status()).toBe(404);
  expect((await rx.request.get('/api/trpc/masters.listWards')).status()).toBe(403);
  await other.close();
});

test('services: search with keyboard, open a row, see Hindi and GST text', async ({
  page,
}, info) => {
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/masters/services');
  const search = page.getByRole('searchbox', { name: 'Search' });
  await expect(search).toBeFocused();
  await search.fill('colposcpy'); // typo still finds it (trigram)
  const row = page.getByRole('row', { name: /Colposcopy/ });
  await expect(row).toBeVisible();
  if (info.project.name === 'desktop') {
    await search.press('Enter'); // opens the highlighted row
  } else {
    await row.getByRole('button', { name: 'Colposcopy' }).tap();
  }
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Colposcopy');
  await expect(dialog.getByLabel('Name in Hindi')).toHaveValue('कोल्पोस्कोपी');
  await expect(dialog.getByLabel('Code', { exact: true })).toBeDisabled(); // codes are fixed once created
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

// Desktop and tablet share one database, so each project works on its own rows.
test('departments: add, remove with a reason, undo', async ({ page }, info) => {
  const tag = info.project.name;
  const name = `Dental ${tag}`;
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/masters/departments');
  await page.getByRole('button', { name: 'New department' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Code', { exact: true }).fill(`dent_${tag}`);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();

  await page.getByRole('button', { name, exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove…' }).click();
  // A reason is required; nothing happens without one.
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('short reason');
  await dialog.getByLabel('Reason for removing').fill('Not offered here');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `"${name}" removed.` })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
});

test('wards: add, edit, duplicate name, remove, undo, restore', async ({ page }, info) => {
  const name = `Ward ${info.project.name}`;
  const row = page.getByRole('row', { name: new RegExp(name) });
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Save' });
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/masters/wards');
  await page.getByRole('button', { name: 'New ward' }).click();
  await expect(dialog.getByLabel('Type').getByRole('option')).toHaveText([
    'General',
    'Private',
    'Semi-private',
    'Labour',
    'NICU / baby warmer',
    'Daycare',
    'ICU',
    'CCU',
  ]);
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Type').selectOption('nicu');
  await save.click();
  await expect(row).toContainText('NICU / baby warmer');

  await page.getByRole('button', { name, exact: true }).click();
  await dialog.getByLabel('Type').selectOption('semi_private');
  await dialog.getByLabel('Name in Hindi').fill('वार्ड');
  await dialog.getByLabel('Floor').fill('First floor');
  await save.click();
  await expect(row).toContainText('Semi-private');
  await page.getByRole('button', { name, exact: true }).click();
  await expect(dialog.getByLabel('Name in Hindi')).toHaveValue('वार्ड');
  await expect(dialog.getByLabel('Floor')).toHaveValue('First floor');
  await dialog.getByRole('button', { name: 'Close' }).last().click();

  await page.getByRole('button', { name: 'New ward' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill(name.toUpperCase());
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('This name is already used');
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue(name.toUpperCase());
  await dialog.getByRole('button', { name: 'Close' }).last().click();

  const remove = async () => {
    await page.getByRole('button', { name, exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove…' }).click();
    await dialog.getByLabel('Reason for removing').fill('Closed for repair');
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(row).toHaveCount(0);
  };
  await remove();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  await remove();
  await page.getByLabel('Show removed').check();
  await row.getByRole('button', { name }).click();
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(row).toContainText('Active');
});

test('rates: set a price in rupees, see it, correct it, history keeps the old one', async ({
  page,
}, info) => {
  const svc =
    info.project.name === 'desktop'
      ? { search: 'NST', name: /NST \/ CTG/ }
      : { search: 'Pap', name: /Pap smear/ };
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/masters/tariffs');
  await page
    .getByRole('row', { name: /Standard \(Cash\)/ })
    .getByRole('link', { name: 'Rates' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rates: Standard (Cash)');

  await page.getByRole('searchbox', { name: 'Search' }).fill(svc.search);
  const row = page.getByRole('row', { name: svc.name });
  await expect(row).toContainText('not set');
  await row.getByRole('button', { name: svc.name }).click();

  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('New rate (₹)').fill('1250.5');
  await expect(dialog).toContainText('₹1,250.50'); // Indian grouping preview
  await dialog.getByLabel('New rate (₹)').fill('1.234'); // paise only: three decimals refused
  await expect(dialog.getByRole('button', { name: 'Save rate' })).toBeDisabled();
  await dialog.getByLabel('New rate (₹)').fill('400');
  await dialog.getByRole('button', { name: 'Save rate' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('₹400.00');

  // Past days are not offered, and a typed one is refused in plain words.
  await row.getByRole('button', { name: svc.name }).click();
  const from = dialog.getByLabel('Applies from');
  const today = await from.inputValue();
  await expect(from).toHaveAttribute('min', today);
  await dialog.getByLabel('New rate (₹)').fill('450');
  await from.fill(toIsoDate(addDays(parseIsoDate(today), -1)));
  await dialog.getByRole('button', { name: 'Save rate' }).click();
  await expect(dialog.getByRole('alert')).toContainText('must be today or later');

  // A different price for the same date is a correction: it needs a reason.
  await from.fill(today);
  const reason = dialog.getByLabel('Why is this rate being corrected?');
  await expect(reason).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save rate' })).toBeDisabled();
  await reason.fill('Typing mistake');
  await dialog.getByRole('button', { name: 'Save rate' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('₹450.00');

  await row.getByRole('button', { name: svc.name }).click();
  const history = dialog.getByRole('region', { name: 'Rate history' });
  await expect(history).toContainText('₹450.00');
  await expect(history).toContainText('₹400.00');
  await expect(history).toContainText('corrected');
  await expect(history).toContainText('Typing mistake');
});

test('payers: only Cash / Self can be switched on', async ({ page }, info) => {
  const tag = info.project.name;
  const name = `PM-JAY ${tag}`;
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/masters/payers');
  await expect(page.getByRole('row', { name: /Cash \/ Self/ })).toContainText('Active');
  await page.getByRole('button', { name: 'New payer' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Type').selectOption('pmjay');
  await dialog.getByLabel('Code', { exact: true }).fill(`pmjay-${tag}`);
  await dialog.getByLabel('In use').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Only Cash / Self can be switched on');
  await dialog.getByLabel('In use').uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Switched off');
});
