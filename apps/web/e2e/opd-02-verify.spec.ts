/**
 * OPD-02 (docs/11 §2.7, Q15): the doctor checks a typed prescription against the photo of her
 * paper. The admin sets "Doctor checks" to All for this test (and back afterwards); reception
 * books a visit with Dr. Sunita Verma, the assistant types the Rx with its photo, and the doctor
 * (the E2E doctor is linked to Dr. Verma) sees the count on her home, opens the check screen and
 * verifies. Desktop and tablet share one database, so each registers its own patient.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { payVisitInCash, registerPatient, signInReady } from './helpers';

async function asUser(browser: Browser, page: Page, user: { username: string }) {
  const ctx = await browser.newContext({
    viewport: page.viewportSize() ?? { width: 1366, height: 768 },
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    hasTouch: test.info().project.name === 'tablet',
  });
  const p = await ctx.newPage();
  await signInReady(p, user);
  return { ctx, page: p };
}

/** "Doctor checks of typed prescriptions": All, or back to the recommended value. */
async function setVerifyMode(admin: Page, all: boolean) {
  await admin.goto('/admin/settings');
  const row = admin.getByTestId('setting-rx.verifyMode');
  // The badge reads exactly "Recommended" or "Changed" ("Use recommended" is a button).
  const badge = (text: string) => row.getByText(text, { exact: true });
  if (all) {
    const choice = row.getByLabel('All', { exact: true });
    if (!(await choice.isChecked())) {
      await choice.check();
      await row.getByRole('button', { name: 'Save' }).click();
      await expect(row.getByText('Saved.')).toBeVisible();
    }
    await expect(badge('Changed')).toBeVisible();
  } else if (await row.getByRole('button', { name: 'Use recommended' }).count()) {
    await row.getByRole('button', { name: 'Use recommended' }).click();
    await expect(badge('Recommended')).toBeVisible();
  }
}

test('doctor checks a typed prescription against the paper photo, then it leaves her list', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180_000);
  const desktop = info.project.name === 'desktop';
  const first = desktop ? 'Lalita' : 'Shobha';
  const mobile = desktop ? '9415600001' : '9415600002';
  const name = `${first} Verifytest`;

  const { ctx: adminCtx, page: admin } = await asUser(browser, page, E2E_USERS.admin);
  await setVerifyMode(admin, true);
  try {
    // ---- reception: a paid visit with Dr. Sunita Verma
    await signInReady(page, E2E_USERS.reception);
    await registerPatient(page, { first, last: 'Verifytest', age: '31', mobile });
    await page.getByRole('link', { name: 'New visit' }).click();
    await page.getByRole('button', { name: /Dr\. Sunita Verma/ }).click();
    await page.getByRole('button', { name: 'Save visit' }).click();
    await payVisitInCash(page);

    // ---- assistant: sent in, seen, Rx typed with the photo of the paper
    const { ctx, page: rx } = await asUser(browser, page, E2E_USERS.assistant);
    await rx.goto('/assistant');
    const card = rx.getByRole('listitem').filter({ hasText: name });
    await card.getByRole('button', { name: 'Send in' }).click();
    await card.getByRole('button', { name: 'Seen' }).click();
    await card.getByRole('link', { name: 'Type Rx' }).click();
    await expect(rx.getByLabel('Medicine line')).toBeVisible();
    const photo = await rx.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 1200;
      c.height = 1600;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#123';
      g.font = '64px serif';
      g.fillText('Rx  pcm 1-0-1 af 5d', 80, 240);
      const blob = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/jpeg', 0.9));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (const x of bytes) s += String.fromCharCode(x);
      return btoa(s);
    });
    await rx.getByTestId('rx-scan-file').setInputFiles({
      name: 'sheet.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(photo, 'base64'),
    });
    await expect(rx.getByRole('img', { name: 'Photo of the paper prescription' })).toBeVisible();
    const line = rx.getByLabel('Medicine line');
    await line.pressSequentially('pcm 1-0-1 af 5d', { delay: 10 });
    await line.press('Enter');
    await expect(rx.getByTestId('rx-row')).toHaveCount(1);
    await rx.getByRole('button', { name: /Save prescription/ }).click();
    await expect(rx.getByTestId('rx-saved')).toContainText('The doctor will check this one');
    await ctx.close();

    // ---- doctor: the count on her home, then the check screen
    const { ctx: docCtx, page: doc } = await asUser(browser, page, E2E_USERS.doctor);
    await doc.goto('/doctor');
    const open = doc.getByRole('link', { name: /Check typed prescriptions/ });
    await expect(open).toContainText(/\d/);
    await open.click();
    await expect(doc).toHaveURL(/\/doctor\/verify$/);
    const list = doc.getByTestId('rx-verify-list');
    await list.getByRole('button', { name: new RegExp(name) }).click();
    const item = doc.getByTestId('rx-verify-item');
    await expect(item.getByRole('heading', { name })).toBeVisible();
    await expect(item).toContainText('Paracetamol 500 mg');
    await expect(item).toContainText('खाने के बाद');
    await expect(item.getByRole('img', { name: 'Photo of the paper prescription' })).toBeVisible();
    await item.getByRole('button', { name: /^Verify/ }).click();
    // Verified: it is gone from her list (the next one, if any, is shown instead).
    await expect(doc.getByText(name)).toHaveCount(0);
    await docCtx.close();
  } finally {
    await setVerifyMode(admin, false);
    await adminCtx.close();
  }
});
