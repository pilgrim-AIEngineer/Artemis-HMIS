/**
 * LAB-01 (docs/16 §1, docs/32 §5): the pathologist fills in a test's unit and normal range, marks
 * the test as checked, and a later change clears the check. Values here are made up for the test,
 * not clinical ranges. Desktop and tablet share one database, so each edits its own test.
 */
import { expect, test } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { signInReady } from './helpers';

test('pathologist sets a normal range, marks the test checked; a later edit clears it', async ({
  page,
}, info) => {
  const testName = info.project.name === 'desktop' ? 'ESR' : 'Prolactin';
  await signInReady(page, E2E_USERS.pathologist);

  await page.goto('/lab');
  await page.getByRole('link', { name: /Lab tests and normal ranges/ }).click();
  await expect(page.getByRole('heading', { name: 'Lab tests and normal ranges' })).toBeVisible();

  await page.getByLabel('Find a test').fill(testName);
  await page
    .getByTestId('lab-test-list')
    .getByRole('button', { name: new RegExp(testName) })
    .click();
  const editor = page.getByTestId('lab-test-editor');
  await expect(editor.getByRole('heading', { name: testName })).toBeVisible();
  await expect(editor.getByTestId('lab-unchecked')).toBeVisible();

  // A single-line test opens its line straight away.
  const line = editor.getByTestId('lab-line');
  await line.getByLabel('Unit', { exact: true }).fill('u/x');
  await line.getByRole('button', { name: 'Add a range' }).click();
  const range = line.getByTestId('lab-range');
  await range.getByLabel('Low', { exact: true }).fill('20');
  await range.getByLabel('High', { exact: true }).fill('10');
  await page.getByTestId('lab-save-bar').getByRole('button', { name: 'Save' }).click();
  await expect(range.getByText('Low must not be more than high.')).toBeVisible();

  await range.getByLabel('Low', { exact: true }).fill('10');
  await range.getByLabel('High', { exact: true }).fill('20');
  await range.getByLabel('Critical below').fill('5');
  await page.getByTestId('lab-save-bar').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('lab-save-bar').getByText('Saved.')).toBeVisible();
  // The line stays open after saving; its summary shows the new range.
  await expect(line.getByRole('button', { expanded: true })).toContainText('10 – 20');

  await editor.getByRole('button', { name: 'Mark as checked' }).click();
  await expect(editor.getByTestId('lab-checked')).toContainText('Checked by E2E Pathologist');

  // Any change needs a new check.
  await line.getByLabel('Unit', { exact: true }).fill('u/y');
  await expect(page.getByTestId('lab-save-bar')).toContainText(
    'Saving will need the pathologist to check this test again.',
  );
  await page.getByTestId('lab-save-bar').getByRole('button', { name: 'Save' }).click();
  await expect(editor.getByTestId('lab-unchecked')).toBeVisible();

  // The saved range is still there after a reload.
  await page.reload();
  await expect(page.getByTestId('lab-test-editor').getByTestId('lab-line')).toContainText('u/y');
  await expect(page.getByTestId('lab-test-editor').getByTestId('lab-line')).toContainText(
    '10 – 20',
  );
});

test('panels list the seeded ANC profile; reception cannot open lab setup', async ({ page }) => {
  await signInReady(page, E2E_USERS.pathologist);
  await page.goto('/lab/panels');
  const anc = page.getByTestId('lab-panel').filter({ hasText: 'ANC profile' });
  await expect(anc).toContainText('Blood group & Rh');
  await expect(anc).toContainText('Each test billed separately');

  await page.context().clearCookies();
  await signInReady(page, E2E_USERS.reception);
  const res = await page.goto('/lab/tests');
  expect(res?.status()).toBe(404);
});
