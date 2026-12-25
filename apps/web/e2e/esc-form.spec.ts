/**
 * Esc on the entry forms (REG-01, FND-06; docs/05 §1.9 "Forgiving"): the first press leaves the
 * field, the next goes back, and a form with something typed in it asks first. Keyboard only, so
 * these run on the desktop project. The only saved values changed are those of patients made here.
 */
import { expect, test, type Page } from '@playwright/test';
import { E2E_USERS } from './fixtures';
import { registerPatient, signInReady } from './helpers';

test.beforeEach(({ page: _page }, info) => {
  test.skip(info.project.name === 'tablet', 'keyboard flow is checked on desktop');
});

const question = (page: Page) => page.getByRole('dialog', { name: 'Discard what you typed?' });
const keep = (page: Page) => question(page).getByRole('button', { name: 'Keep typing' });

/** Esc, Esc: the first leaves the field the cursor is in, the second is the one that goes back. */
async function escTwice(page: Page) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

test('new patient: Esc leaves the field, then asks, and only Discard loses the entry', async ({
  page,
}) => {
  await signInReady(page, E2E_USERS.reception);
  await page.goto('/reception/patients/new');
  const first = page.getByLabel('First name');
  await first.fill('Esc');
  await page.getByText('Female', { exact: true }).click();
  await page.getByLabel(/get prescriptions, bills, reports/).check();
  await first.focus();

  await page.keyboard.press('Escape');
  await expect(first).not.toBeFocused();
  await expect(question(page)).toHaveCount(0);

  // Every way of keeping closes the box, puts the cursor back and leaves the form as it was.
  for (const back of ['Enter', 'Escape', 'click'] as const) {
    if (back !== 'Enter') await page.keyboard.press('Escape'); // the cursor is back in the field
    await page.keyboard.press('Escape');
    await expect(keep(page)).toBeFocused();
    if (back === 'click') await keep(page).click();
    else await page.keyboard.press(back);
    await expect(question(page)).toHaveCount(0);
    await expect(first).toBeFocused();
    await expect(page).toHaveURL(/\/reception\/patients\/new$/);
    await expect(first).toHaveValue('Esc');
    await expect(page.getByRole('radio', { name: 'Female', exact: true })).toBeChecked();
    await expect(page.getByLabel(/get prescriptions, bills, reports/)).toBeChecked();
    await expect(page.getByText('Please fill this in.')).toHaveCount(0); // Enter did not submit
  }

  await escTwice(page);
  await question(page).getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(/\/reception$/);
});

test('patient form: what the system filled in is not "typed", a changed tick is', async ({
  page,
}) => {
  await signInReady(page, E2E_USERS.reception);
  await registerPatient(page, { first: 'Kiran', last: 'Escwala', age: '31', mobile: '9415100086' });
  const patient = page.url().split('?')[0]!;

  // Defaults (district, state) and the suggested Hindi name: typing a name and erasing it again.
  await page.goto('/reception/patients/new');
  const first = page.getByLabel('First name');
  await first.fill('Esc');
  await expect(page.getByLabel('Name in Hindi')).not.toHaveValue('');
  await first.fill('');
  await expect(page.getByLabel('Name in Hindi')).toHaveValue('');
  await escTwice(page);
  await expect(page).toHaveURL(/\/reception$/);

  // Family member: mobile, surname and address are copied from the relative.
  await page.goto(patient);
  await page.getByRole('link', { name: 'Add family member' }).click();
  await expect(page.getByLabel('Mobile number', { exact: true })).toHaveValue('9415100086');
  await page.getByLabel('Surname').focus();
  await escTwice(page);
  await expect(page).toHaveURL(/\/reception$/);

  // Edit: untouched goes back to the patient; a tick alone is a change.
  await page.goto(`${patient}/edit`);
  await expect(first).toHaveValue('Kiran');
  await first.focus();
  await escTwice(page);
  await expect(page).toHaveURL(patient);

  await page.goto(`${patient}/edit`);
  await expect(first).toHaveValue('Kiran');
  await page.getByRole('checkbox', { name: 'No mobile number' }).check();
  await escTwice(page);
  await expect(keep(page)).toBeFocused();
  await question(page).getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(patient);
});

test('edit opened from the patient page: untouched goes straight back, and the Hindi name is safe', async ({
  page,
}) => {
  await signInReady(page, E2E_USERS.reception);
  // By clicks, not page loads: the form then opens on what the earlier pages have already fetched,
  // here the patient and the district and state suggested for a new one.
  await registerPatient(page, {
    first: 'Sunita',
    last: 'Escwala',
    age: '28',
    mobile: '9415100088',
  });
  const patient = page.url().split('?')[0]!;
  const first = page.getByLabel('First name');
  const nameHi = page.getByLabel('Name in Hindi');
  const openEdit = async () => {
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(first).toHaveValue('Sunita');
    await expect(nameHi).toHaveValue('सुनीता एस्क्वला');
    await first.focus();
  };
  await openEdit();
  await escTwice(page);
  await expect(page).toHaveURL(patient);

  // The same with only the patient fetched before.
  await page.goto(patient);
  await openEdit();
  await escTwice(page);
  await expect(page).toHaveURL(patient);

  // A real change is still asked about, and correcting the English name leaves the Hindi one alone.
  await page.goto(patient);
  await openEdit();
  await first.fill('Sunitaa');
  await escTwice(page);
  await expect(keep(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toHaveValue('Sunitaa');
  await page.getByRole('button', { name: 'Save patient' }).click();
  await expect(page).toHaveURL(patient);
  await page.reload();
  await expect(page.getByText('Sunitaa Escwala').first()).toBeVisible();
  await expect(page.getByText('सुनीता एस्क्वला').first()).toBeVisible();
});

test('the Esc that closes "Possible existing patient" stays on the form', async ({ page }) => {
  await signInReady(page, E2E_USERS.reception);
  await registerPatient(page, { first: 'Meena', last: 'Escwala', age: '40', mobile: '9415100087' });
  await page.goto('/reception/patients/new');
  await page.getByLabel('First name').fill('Mina');
  await page.getByLabel('Surname').fill('Escwala');
  await page.getByText('Female', { exact: true }).click();
  await page.getByLabel('Age', { exact: true }).fill('40');
  await page.getByLabel('Mobile number', { exact: true }).fill('9415100087');
  await page.getByLabel(/has heard this notice/).check();
  await page.getByRole('button', { name: 'Save patient' }).click();
  const duplicate = page.getByRole('dialog', { name: 'Possible existing patient' });
  await expect(duplicate).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(duplicate).toHaveCount(0);
  await expect(question(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/reception\/patients\/new$/);
  await expect(page.getByLabel('First name')).toHaveValue('Mina');
});

test('Esc on the lock screen leaves the half-typed form behind it alone', async ({ page }) => {
  await signInReady(page, E2E_USERS.reception);
  await page.goto('/reception/patients/new');
  await page.getByLabel('First name').fill('Esc');
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  const lock = page.getByRole('dialog', { name: 'Screen locked' });
  await expect(lock).toBeVisible();
  await escTwice(page);
  await expect(question(page)).toHaveCount(0);
  await page.keyboard.type(E2E_USERS.reception.pin);
  await page.keyboard.press('Enter');
  await expect(lock).toHaveCount(0);
  await expect(page).toHaveURL(/\/reception\/patients\/new$/);
  await expect(page.getByLabel('First name')).toHaveValue('Esc');
});

test('facility profile: Esc asks after a change, not after saving', async ({ page }) => {
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/facility');
  const name = page.getByLabel('Hospital name');
  await expect(name).toHaveValue('E2E Hospital');
  await expect(name).toBeFocused();
  await escTwice(page);
  await expect(page).toHaveURL(/\/admin$/);

  await page.goto('/admin/facility');
  await expect(name).toHaveValue('E2E Hospital');
  await page.getByLabel('Drug licence numbers').fill('UP-00-000');
  await escTwice(page);
  await expect(keep(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Drug licence numbers')).toHaveValue('UP-00-000');

  // Once saved there is nothing to lose. The server drops the space, so the profile is unchanged.
  await page.reload();
  await expect(name).toHaveValue('E2E Hospital');
  await name.fill('E2E Hospital ');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await name.focus();
  await escTwice(page);
  await expect(page).toHaveURL(/\/admin$/);
});

test('print header: a changed colour, tick or line asks before Esc goes back', async ({ page }) => {
  await signInReady(page, E2E_USERS.admin);
  await page.goto('/admin/print');
  const nameHi = page.getByLabel('Hospital name in Hindi');
  await expect(nameHi).toBeFocused();
  await escTwice(page);
  await expect(page).toHaveURL(/\/admin$/);

  const colour = page.locator('#accent-picker');
  const tick = page.getByRole('checkbox');
  const changes: [() => Promise<void>, () => Promise<void>][] = [
    [() => colour.fill('#0b6e4f'), () => expect(colour).toHaveValue('#0b6e4f')],
    [() => tick.click(), () => expect(tick).not.toBeChecked()],
    [() => nameHi.fill('अस्पताल'), () => expect(nameHi).toHaveValue('अस्पताल')],
  ];
  for (const [change, kept] of changes) {
    await page.goto('/admin/print');
    await expect(nameHi).toBeFocused();
    await change();
    await escTwice(page);
    await expect(keep(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/print$/);
    await kept();
  }
});
