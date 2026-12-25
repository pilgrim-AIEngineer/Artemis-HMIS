import { whatsappConsent, withTx } from '@hmis/db';
import { insertUser } from '@hmis/db/auth';
import { auditLog, patient, patientConsent } from '@hmis/db/schema';
import { CONSENT_NOTICE_VERSION, type RegisterWithConsentInput } from '@hmis/shared';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  PASSWORD,
  setupAuthFixture,
  trpcError,
  type AuthFixture,
  type TestBrowser,
} from '../../../../../test/auth-fixture';

let f: AuthFixture;
let reception: TestBrowser;
let nurse: TestBrowser;
let admin: TestBrowser;
let noRoles: TestBrowser;

beforeAll(async () => {
  f = await setupAuthFixture(inject('testPgAdminUrl'));
  const login = async (username: string) => {
    const b = f.browser();
    await b.login(username);
    return b;
  };
  reception = await login(f.users.reception.username);
  nurse = await login(f.users.nurse.username);
  admin = await login(f.users.admin.username);
  noRoles = await login(f.users.noRoles.username);
});

afterAll(async () => {
  await f.close();
});

const form = (over: Partial<RegisterWithConsentInput> = {}): RegisterWithConsentInput => ({
  firstName: 'anita',
  lastName: 'gupta',
  sex: 'F',
  age: '30',
  mobile: '9415000001',
  consent: { dataProcessing: true, whatsapp: false },
  ...over,
});

describe('patients access (AGENTS.md rule 6)', () => {
  it('lets reception create, edit, search and read', async () => {
    const out = await reception.call((c) => c.patients.create(form()));
    expect(out.status).toBe('created');
    if (out.status !== 'created') return;
    expect(out.uhid).toBe('UH-000001');
    const got = await reception.call((c) => c.patients.get({ id: out.id }));
    expect(got).toMatchObject({ fullName: 'Anita Gupta', sex: 'F', dobIsEstimated: true });
    const found = await reception.call((c) => c.patients.search({ q: 'anita' }));
    expect(found.rows.map((r) => r.id)).toContain(out.id);
    const upd = await reception.call((c) =>
      c.patients.update({ ...form({ occupation: 'Teacher' }), id: out.id, age: undefined }),
    );
    expect(upd.identityChanged).toBe(false);
  });

  it('lets the nurse look up patients but not register or edit', async () => {
    expect(
      (await nurse.call((c) => c.patients.search({ q: 'anita' }))).rows.length,
    ).toBeGreaterThan(0);
    for (const call of [
      () => nurse.call((c) => c.patients.create(form({ mobile: '9415000002' }))),
      () =>
        nurse.call((c) =>
          c.patients.checkDuplicates({ firstName: 'a', mobile: '9415000001', age: '3' }),
        ),
      () => nurse.call((c) => c.patients.defaults()),
    ]) {
      expect((await trpcError(call())).code).toBe('FORBIDDEN');
    }
    const [row] = await f.db.select().from(patient).limit(1);
    expect(
      (
        await trpcError(
          nurse.call((c) => c.patients.update({ ...form(), id: row!.id, age: undefined })),
        )
      ).code,
    ).toBe('FORBIDDEN');
  });

  it('refuses admin registration (no clinical/front-desk edit) and users without roles', async () => {
    expect((await trpcError(admin.call((c) => c.patients.create(form())))).code).toBe('FORBIDDEN');
    expect((await trpcError(noRoles.call((c) => c.patients.search({ q: 'anita' })))).code).toBe(
      'FORBIDDEN',
    );
    expect((await trpcError(f.browser().call((c) => c.patients.search({ q: 'anita' })))).code).toBe(
      'UNAUTHORIZED',
    );
  });

  it('keeps hospitals apart', async () => {
    const [row] = await f.db.select().from(patient).limit(1);
    const receptionB = f.browser();
    const username = `reception_b_${Date.now().toString(36)}`;
    await withTx({ db: f.db, userId: null }, (tx) =>
      insertUser(tx, {
        facilityId: f.b.facilityId,
        username,
        fullName: 'Reception B',
        password: PASSWORD,
        roles: ['reception'],
      }),
    );
    await receptionB.login(username);
    const other = await trpcError(receptionB.call((c) => c.patients.get({ id: row!.id })));
    expect((await receptionB.call((c) => c.patients.search({ q: 'anita' }))).rows).toEqual([]);
    expect(other.code).toBe('NOT_FOUND');
  });
});

describe('registration flow (REG-01)', () => {
  it('returns duplicates instead of creating, then creates with an override reason', async () => {
    const mobile = '9415000010';
    const first = await reception.call((c) =>
      c.patients.create(form({ mobile, firstName: 'Sunita', lastName: 'Verma' })),
    );
    expect(first.status).toBe('created');

    const live = await reception.call((c) =>
      c.patients.checkDuplicates({ firstName: 'Suneeta', lastName: 'Verma', mobile, age: '31' }),
    );
    expect(live).toHaveLength(1);

    const again = await reception.call((c) =>
      c.patients.create(form({ mobile, firstName: 'Suneeta', lastName: 'Verma', age: '31' })),
    );
    expect(again.status).toBe('duplicates');
    if (again.status !== 'duplicates') return;
    expect(again.matches[0]).toMatchObject({ fullName: 'Sunita Verma' });

    const forced = await reception.call((c) =>
      c.patients.create(
        form({
          mobile,
          firstName: 'Suneeta',
          lastName: 'Verma',
          age: '31',
          duplicateOverride: { reason: 'Sisters, different people' },
        }),
      ),
    );
    expect(forced.status).toBe('created');
    if (forced.status !== 'created') return;
    const audit = await f.db.select().from(auditLog).where(eq(auditLog.rowId, forced.id));
    expect(JSON.stringify(audit[0]?.after)).toContain('Sisters, different people');
  });

  it('warns when only the second number matches, in the live check and on save (#59)', async () => {
    const [stored, main] = ['9415000011', '9415000012'];
    const person = { firstName: 'Savita', lastName: 'Mishra' };
    const first = await reception.call((c) =>
      c.patients.create(form({ ...person, mobile: stored })),
    );
    if (first.status !== 'created') throw new Error('not created');
    for (const numbers of [{ mobile: main, altMobile: stored }, { altMobile: stored }]) {
      const live = await reception.call((c) =>
        c.patients.checkDuplicates({ ...person, ...numbers, age: form().age }),
      );
      expect(live.map((m) => m.id)).toEqual([first.id]);
    }
    const again = await reception.call((c) =>
      c.patients.create(form({ ...person, mobile: main, altMobile: stored })),
    );
    expect(again).toMatchObject({ status: 'duplicates', matches: [{ id: first.id }] });
  });

  it('validates input with i18n keys, not SQL errors', async () => {
    const e1 = await trpcError(reception.call((c) => c.patients.create(form({ mobile: '12345' }))));
    expect(e1.code).toBe('BAD_REQUEST');
    const e2 = await trpcError(
      reception.call((c) => c.patients.create(form({ age: '200', mobile: '9415000020' }))),
    );
    expect(e2.code).toBe('BAD_REQUEST');
    const e3 = await trpcError(
      reception.call((c) => c.patients.create(form({ age: undefined, mobile: '9415000021' }))),
    );
    expect(e3.code).toBe('BAD_REQUEST');
    const e4 = await trpcError(
      reception.call((c) =>
        c.patients.create(form({ age: undefined, dob: '2999-01-01', mobile: '9415000022' })),
      ),
    );
    expect(e4.message).toBe('errors.patient.ageInvalid');
  });

  it('registers without a mobile when a reason is given, and skips the duplicate check', async () => {
    const out = await reception.call((c) =>
      c.patients.create(form({ mobile: undefined, noMobileReason: 'No phone in family' })),
    );
    expect(out.status).toBe('created');
  });

  it('suggests localities as you type, including learned ones', async () => {
    await reception.call((c) =>
      c.patients.create(form({ mobile: '9415000030', localityName: 'Ramnagar Colony' })),
    );
    const hits = await reception.call((c) => c.patients.localities({ q: 'ramnag' }));
    expect(hits.map((h) => h.name)).toContain('Ramnagar Colony');
  });
});

describe('DPDP notice and consent at registration (D-9, #39)', () => {
  const rowsOf = (patientId: string) =>
    f.db
      .select()
      .from(patientConsent)
      .where(eq(patientConsent.patientId, patientId))
      .orderBy(asc(patientConsent.kind));

  it('records treatment consent and the WhatsApp choice with the notice version', async () => {
    const out = await reception.call((c) =>
      c.patients.create(
        form({ mobile: '9415000801', consent: { dataProcessing: true, whatsapp: true } }),
      ),
    );
    if (out.status !== 'created') throw new Error('not created');
    const rows = await rowsOf(out.id);
    expect(rows.map((r) => [r.kind, r.granted, r.noticeVersion, r.capturedBy])).toEqual([
      ['data_processing', true, CONSENT_NOTICE_VERSION, f.users.reception.id],
      ['whatsapp', true, CONSENT_NOTICE_VERSION, f.users.reception.id],
    ]);
    expect(await whatsappConsent(f.db, f.a.facilityId, out.id)).toBe(true);
  });

  it('keeps WhatsApp off unless ticked', async () => {
    const out = await reception.call((c) => c.patients.create(form({ mobile: '9415000802' })));
    if (out.status !== 'created') throw new Error('not created');
    expect(await whatsappConsent(f.db, f.a.facilityId, out.id)).toBe(false);
  });

  it('refuses to register without the treatment consent', async () => {
    for (const consent of [undefined, { dataProcessing: false, whatsapp: false }]) {
      const err = await trpcError(
        reception.call((c) =>
          c.patients.create({ ...form({ mobile: '9415000803' }), consent } as never),
        ),
      );
      expect(err.code).toBe('BAD_REQUEST');
    }
    const [none] = await f.db.select().from(patient).where(eq(patient.mobile, '9415000803'));
    expect(none).toBeUndefined();
  });

  it('writes no consent when the duplicate prompt stops the registration', async () => {
    const first = await reception.call((c) =>
      c.patients.create(form({ firstName: 'kusum', mobile: '9415000804' })),
    );
    if (first.status !== 'created') throw new Error('not created');
    const again = await reception.call((c) =>
      c.patients.create(form({ firstName: 'kusum', mobile: '9415000804' })),
    );
    expect(again.status).toBe('duplicates');
    const all = await f.db
      .select({ id: patientConsent.id })
      .from(patientConsent)
      .innerJoin(patient, eq(patient.id, patientConsent.patientId))
      .where(eq(patient.mobile, '9415000804'));
    expect(all).toHaveLength(2); // only the first registration's two rows
  });

  it('records consent once when the same registration arrives twice together (#59)', async () => {
    const consentCount = () =>
      f.db.$count(patientConsent, eq(patientConsent.facilityId, f.a.facilityId));
    const before = await consentCount();
    const create = () => reception.call((c) => c.patients.create(form({ mobile: '9415000807' })));
    const out = await Promise.all([create(), create()]);
    expect(out.map((o) => o.status).sort()).toEqual(['created', 'duplicates']);
    const created = out.find((o) => o.status === 'created')!;
    expect(await rowsOf(created.id)).toHaveLength(2);
    expect(await consentCount()).toBe(before + 2);
  });

  it('lets the desk give and withdraw WhatsApp; the latest answer wins', async () => {
    const out = await reception.call((c) => c.patients.create(form({ mobile: '9415000805' })));
    if (out.status !== 'created') throw new Error('not created');
    const id = out.id;
    const given = await reception.call((c) =>
      c.patients.setWhatsappConsent({ patientId: id, granted: true }),
    );
    const wa = given.find((x) => x.kind === 'whatsapp');
    expect(wa).toMatchObject({ granted: true, noticeVersion: CONSENT_NOTICE_VERSION });
    expect(wa?.capturedByName).toBeTruthy();
    expect(await whatsappConsent(f.db, f.a.facilityId, id)).toBe(true);
    await reception.call((c) => c.patients.setWhatsappConsent({ patientId: id, granted: false }));
    expect(await whatsappConsent(f.db, f.a.facilityId, id)).toBe(false);
    // Nothing is edited: three WhatsApp rows (registration, give, withdraw).
    expect((await rowsOf(id)).filter((r) => r.kind === 'whatsapp')).toHaveLength(3);
    const seen = await nurse.call((c) => c.patients.consents({ patientId: id }));
    expect(seen.map((c) => [c.kind, c.granted])).toEqual([
      ['whatsapp', false],
      ['data_processing', true],
      ['abdm_share', null],
    ]);
  });

  it('needs patient.update to change consent and never crosses hospitals', async () => {
    const out = await reception.call((c) => c.patients.create(form({ mobile: '9415000806' })));
    if (out.status !== 'created') throw new Error('not created');
    const id = out.id;
    const denied = await trpcError(
      nurse.call((c) => c.patients.setWhatsappConsent({ patientId: id, granted: true })),
    );
    expect(denied.code).toBe('FORBIDDEN');
    const otherB = f.browser();
    await otherB.login(f.users.adminB.username);
    const hidden = await trpcError(otherB.call((c) => c.patients.consents({ patientId: id })));
    expect(['NOT_FOUND', 'FORBIDDEN']).toContain(hidden.code);
  });
});
