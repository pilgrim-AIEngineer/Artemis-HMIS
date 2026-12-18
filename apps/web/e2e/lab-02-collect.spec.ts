/**
 * LAB-02 (docs/16 §2, docs/32 §5): lab tests billed at the desk become lab orders; once the bill
 * is paid the lab tech collects them tube by tube and writes the lab number shown on screen; a
 * haemolysed tube is rejected and drawn again under a new letter. A test the doctor ordered that
 * is not paid yet waits under "Not paid" and can be collected only with a written reason.
 * Desktop and tablet share one database, so each uses its own patients. Synthetic data only.
 */
import { expect, test, type Page } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { payVisitInCash, registerPatient, signInReady } from './helpers';

const LAST = 'Labtest';

async function switchUser(page: Page, user: { username: string }) {
  await page.context().clearCookies();
  await signInReady(page, user);
}

/** Registers a patient and books Dr. Verma; leaves the "visit created" panel open. */
async function bookVisit(page: Page, p: { first: string; mobile: string }) {
  await registerPatient(page, { first: p.first, last: LAST, age: '31', mobile: p.mobile });
  await page.getByRole('link', { name: 'New visit' }).click();
  await page.getByRole('button', { name: /Dr\. Sunita Verma/ }).click();
  await page.getByRole('button', { name: 'Save visit' }).click();
}

/** Desk billing: lab tests added to the visit's bill, paid in full in cash. */
async function billAndPayLab(page: Page, tests: string[]) {
  await page.getByTestId('visit-created').getByRole('link', { name: 'Open bill' }).click();
  await page.waitForURL(/\/billing\/bills\/[0-9a-f-]{36}$/);
  const add = page.getByRole('combobox', { name: 'Add service' });
  for (const [i, name] of tests.entries()) {
    await add.fill(name);
    await expect(page.getByRole('option', { name: new RegExp(name) }).first()).toBeVisible();
    await add.press('Enter');
    await expect(page.getByTestId('bill-line')).toHaveCount(i + 2);
  }
  await page.getByTestId('collect').click();
  await page.getByTestId('payment-dialog').getByTestId('pay-submit').click();
  await page.getByTestId('confirm-money-ok').click();
  await expect(page.getByTestId('payment-done')).toBeVisible();
}

/** A small JPEG "photo" of the paper Rx, drawn in the page (rx.requirePhoto is on by default). */
async function sheetPhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 300;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#123';
    g.font = '32px sans-serif';
    g.fillText('Rx  TSH', 40, 80);
    const blob = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/jpeg', 0.9));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const x of bytes) s += String.fromCharCode(x);
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

/** The doctor is seen; the assistant types an Rx with one order (TSH), which is not paid. */
async function orderFromRx(page: Page, name: string) {
  await page.goto('/assistant');
  const card = page.getByRole('listitem').filter({ hasText: name });
  await card.getByRole('button', { name: 'Send in' }).click();
  await card.getByRole('button', { name: 'Seen' }).click();
  await card.getByRole('link', { name: 'Type Rx' }).click();
  await expect(page.getByRole('heading', { name: 'Type the prescription' })).toBeVisible();
  await page.getByTestId('rx-scan-file').setInputFiles({
    name: 'sheet.jpg',
    mimeType: 'image/jpeg',
    buffer: await sheetPhoto(page),
  });
  await expect(page.getByTestId('rx-need-photo')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Orders' }).click();
  await page.getByTestId('rx-quick-orders').getByLabel('TSH', { exact: true }).check();
  await page.getByRole('button', { name: /Save prescription/ }).click();
  await expect(page.getByTestId('rx-saved')).toContainText('1 order sent to billing.');
}

async function openVisit(page: Page, name: string) {
  await page.getByLabel('Find by name, UHID or lab no.').fill(name);
  const row = page.getByTestId('lab-collect-row').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row.click();
  const visit = page.getByTestId('lab-visit');
  await expect(visit).toContainText(name);
  return visit;
}

test('lab tests: collect tube by tube, write the number, reject and redraw; unpaid needs a reason', async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const desktop = info.project.name === 'desktop';
  const paid = `${desktop ? 'Rekha' : 'Mamta'} ${LAST}`;
  const unpaid = `${desktop ? 'Kusum' : 'Bimla'} ${LAST}`;
  await page.addInitScript(`window.print = () => {};`);

  // --- Reception: CBC (EDTA) + TSH (serum) billed at the desk and paid.
  await signInReady(page, E2E_USERS.reception);
  await bookVisit(page, {
    first: paid.split(' ')[0]!,
    mobile: desktop ? '9415300071' : '9415300072',
  });
  await billAndPayLab(page, ['Complete blood count', 'TSH']);
  // A second patient pays the consultation only; the doctor then orders TSH.
  await bookVisit(page, {
    first: unpaid.split(' ')[0]!,
    mobile: desktop ? '9415300073' : '9415300074',
  });
  await payVisitInCash(page);
  await switchUser(page, E2E_USERS.assistant);
  await orderFromRx(page, unpaid);

  // --- Lab tech opens the collection screen from the lab home.
  await switchUser(page, E2E_USERS.labTech);
  await page.goto('/lab');
  await page.getByRole('link', { name: /Sample collection/ }).click();
  await expect(page.getByRole('heading', { name: 'Sample collection', level: 1 })).toBeVisible();

  let visit = await openVisit(page, paid);
  const pending = visit.getByTestId('lab-pending-tube');
  await expect(pending).toHaveCount(2);
  const edta = pending.filter({ hasText: 'EDTA' });
  await expect(edta).toContainText('Complete blood count (CBC)');
  await expect(edta).toContainText('Paid');

  // First tube: the lab number is given now; the screen says what to write on the tube.
  await edta.getByRole('button', { name: 'Collected' }).click();
  const label = visit.getByTestId('lab-write-label');
  await expect(label).toContainText(/\d+-A/);
  const seq = (await label.textContent())?.match(/(\d+)-A/)?.[1];
  expect(seq).toBeTruthy();
  await expect(visit.getByTestId('lab-number')).toContainText('LB/');

  // The second tube already shows its label on the button.
  const serum = visit.getByTestId('lab-pending-tube');
  await expect(serum).toHaveCount(1);
  await serum.getByRole('button', { name: `Collected · ${seq}-B` }).click();
  await expect(label).toContainText(`${seq}-B`);
  await expect(visit).toContainText('All tubes collected.');
  await expect(visit.getByTestId('lab-tube')).toHaveCount(2);

  // The EDTA tube is haemolysed: reject it; its test comes back to be drawn again.
  const tubeA = visit.getByTestId('lab-tube').filter({ hasText: `${seq}-A` });
  await tubeA.getByRole('button', { name: 'Reject' }).click();
  const form = tubeA.getByTestId('lab-reject-form');
  const rejectButton = form.getByRole('button', { name: 'Reject and draw again' });
  await expect(rejectButton).toBeDisabled();
  await form.getByRole('radio', { name: 'Haemolysed' }).click();
  await rejectButton.click();
  await expect(tubeA).toHaveAttribute('data-state', 'rejected');
  await expect(tubeA).toContainText('Rejected (Haemolysed) by E2E Lab Tech');

  const redraw = visit.getByTestId('lab-pending-tube');
  await expect(redraw).toHaveCount(1);
  await expect(redraw).toContainText('Draw again');
  await redraw.getByRole('button', { name: `Collected · ${seq}-C` }).click();
  await expect(label).toContainText(`${seq}-C`);
  await expect(visit.getByTestId('lab-tube').filter({ hasText: `${seq}-C` })).toContainText(
    'replaces A',
  );

  // --- The unpaid order waits under "Not paid"; collecting it needs a written reason.
  await page.getByLabel('Find by name, UHID or lab no.').fill('');
  await page.getByRole('button', { name: /^Not paid/ }).click();
  await expect(page.getByTestId('lab-collect-row').filter({ hasText: unpaid })).toHaveCount(1);
  visit = await openVisit(page, unpaid);
  const tube = visit.getByTestId('lab-pending-tube');
  await expect(tube).toContainText('Not paid');
  const anyway = tube.getByRole('button', { name: 'Collect without payment' });
  await expect(anyway).toBeDisabled();
  await tube.getByLabel('Why collect before payment').fill('Doctor asked for it urgently');
  await anyway.click();
  await expect(visit.getByTestId('lab-write-label')).toContainText(/\d+-A/);
  await expect(visit.getByTestId('lab-tube')).toContainText(
    'before payment: Doctor asked for it urgently',
  );
});
