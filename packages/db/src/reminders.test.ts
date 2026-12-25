import { inspect } from 'node:util';
import {
  addDays,
  createPregnancySchema,
  parseIsoDate,
  recordDoseSchema,
  toIsoDate,
} from '@hmis/shared';
import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { clinicalNote, messageOutbox, patient, patientConsent, pregnancy } from '../schema';
import { IST, setupOpdFixture, type OpdFixture } from '../testing/opd';
import { activePregnancies, createPregnancy } from './anc';
import { recordDose } from './paeds';
import { queueDailyReminders, queueDailyRemindersAll, ReminderRunError } from './reminders';
import { writeSetting } from './settings';

let fx: OpdFixture;
const BOOKED = IST('2026-10-26T10:00:00');
const at7pm = (date: string) => IST(`${date}T19:00:00`);
const plus = (d: string, n: number) => toIsoDate(addDays(parseIsoDate(d), n));

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
  await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', true));
});
afterAll(async () => {
  await fx.t.close();
});

const agree = (patientId: string) =>
  fx.run((tx) =>
    tx.insert(patientConsent).values({
      id: uuidv7(),
      facilityId: fx.f.facilityId,
      patientId,
      kind: 'whatsapp',
      granted: true,
      at: BOOKED,
      method: 'verbal_recorded',
    }),
  );
const outbox = (patientId: string) =>
  fx.t.app.select().from(messageOutbox).where(eq(messageOutbox.patientId, patientId));

describe('reminder.daily run (MSG-01)', () => {
  it('queues the follow-up reminder 1 day before the date, for 10 am, once', async () => {
    const patientId = await fx.newPatient();
    await agree(patientId);
    const v = await fx.visit({ patientId }, BOOKED);
    const followUp = '2026-11-05';
    await fx.t.owner.insert(clinicalNote).values({
      id: uuidv7(),
      facilityId: fx.f.facilityId,
      encounterId: v.encounterId,
      patientId,
      followUpDate: followUp,
      enteredBy: fx.f.userId,
    });
    // 7 pm on 3 Nov: tomorrow is the 4th, and the reminder is for visits of the 5th.
    const early = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2026-11-02'));
    expect(early.followUp).toBe(0);
    const run = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2026-11-03'));
    expect(run.followUp).toBe(1);
    const [msg] = await outbox(patientId);
    expect(msg).toMatchObject({ templateKind: 'follow_up', status: 'queued' });
    expect(msg!.sendAfter).toEqual(IST('2026-11-04T10:00:00'));
    expect(msg!.variables).toMatchObject({ date: '05-Nov-2026' });
    // The same run twice does not message twice.
    const again = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2026-11-03'));
    expect(again.followUp).toBe(0);
    expect(await outbox(patientId)).toHaveLength(1);
  });

  it('still queues the follow-up reminder when the run of the day before was missed (#82)', async () => {
    const patientId = await fx.newPatient();
    await agree(patientId);
    const v = await fx.visit({ patientId }, BOOKED);
    await fx.t.owner.insert(clinicalNote).values({
      id: uuidv7(),
      facilityId: fx.f.facilityId,
      encounterId: v.encounterId,
      patientId,
      followUpDate: '2027-03-05',
      enteredBy: fx.f.userId,
    });
    // The 3 Mar 19:00 run never happened; the 4 Mar run catches the visit of the 5th up.
    const run = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2027-03-04'));
    expect(run.followUp).toBe(1);
    const [msg] = await outbox(patientId);
    expect(msg).toMatchObject({ templateKind: 'follow_up', status: 'queued' });
    expect(msg!.sendAfter).toEqual(IST('2027-03-05T10:00:00'));
    // The next runs neither repeat it nor message for a visit that is already today.
    await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2027-03-05'));
    expect(await outbox(patientId)).toHaveLength(1);
  });

  it('does not queue anything for a patient without consent beyond the withheld record', async () => {
    const patientId = await fx.newPatient();
    const v = await fx.visit({ patientId }, BOOKED);
    await fx.t.owner.insert(clinicalNote).values({
      id: uuidv7(),
      facilityId: fx.f.facilityId,
      encounterId: v.encounterId,
      patientId,
      followUpDate: '2026-12-05',
      enteredBy: fx.f.userId,
    });
    const run = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2026-12-03'));
    expect(run.followUp).toBe(0);
    expect((await outbox(patientId)).map((m) => m.status)).toEqual(['skipped_no_consent']);
  });

  it('queues the ANC reminder 2 days before the suggested visit', async () => {
    const patientId = await fx.newPatient();
    await agree(patientId);
    await fx.run((tx) =>
      createPregnancy(
        tx,
        { facilityId: fx.f.facilityId, userId: fx.f.userId, mtp: { view: false, edit: false } },
        createPregnancySchema.parse({ patientId, idempotencyKey: uuidv7(), lmp: '2026-07-20' }),
        BOOKED,
      ),
    );
    const list = await activePregnancies(
      fx.t.app,
      { facilityId: fx.f.facilityId, userId: fx.f.userId, mtp: { view: false, edit: false } },
      BOOKED,
    );
    const due = list.find((p) => p.patientId === patientId)!.nextVisit!.date;
    // Visit on D: the reminder goes at 10 am on D-2, queued by the run at 7 pm on D-3.
    const run = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm(plus(due, -3)));
    expect(run.anc).toBe(1);
    const [msg] = await outbox(patientId);
    expect(msg).toMatchObject({ templateKind: 'anc_reminder', status: 'queued' });
    expect(msg!.sendAfter).toEqual(IST(`${plus(due, -2)}T10:00:00`));
  });

  it('does nothing while WhatsApp is off', async () => {
    await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', false));
    const run = await queueDailyReminders(fx.t.app, fx.f.facilityId, at7pm('2026-11-03'));
    expect(run).toEqual({ followUp: 0, anc: 0, vaccine: 0 });
    await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', true));
  });
});

describe('a missed or failed run (#82)', () => {
  const followUp = async (date: string) => {
    const patientId = await fx.newPatient();
    await agree(patientId);
    const v = await fx.visit({ patientId }, BOOKED);
    await fx.t.owner.insert(clinicalNote).values({
      id: uuidv7(),
      facilityId: fx.f.facilityId,
      encounterId: v.encounterId,
      patientId,
      followUpDate: date,
      enteredBy: fx.f.userId,
    });
    return patientId;
  };
  /** A pregnancy booked 4 weeks (the first interval) before the wanted visit date. */
  const ancVisit = async (date: string) => {
    const patientId = await fx.newPatient();
    await agree(patientId);
    const booked = plus(date, -28);
    const lmp = plus(booked, -70);
    await fx.run((tx) =>
      createPregnancy(
        tx,
        { facilityId: fx.f.facilityId, userId: fx.f.userId, mtp: { view: false, edit: false } },
        createPregnancySchema.parse({ patientId, idempotencyKey: uuidv7(), lmp }),
        IST(`${booked}T10:00:00`),
      ),
    );
    return patientId;
  };
  /** A child whose 6-week doses are due on `dob` + 42 days. */
  const child = async (dob: string) => {
    const patientId = await fx.newPatient();
    await fx.t.owner.update(patient).set({ dob }).where(eq(patient.id, patientId));
    for (const itemCode of ['BCG-1', 'OPV-1', 'HEPB-1']) {
      const dose = { idempotencyKey: uuidv7(), patientId, itemCode, vaccineName: itemCode };
      const given = { batchNo: 'B-1', expiry: '2029-12-31', site: 'left_thigh', route: 'im' };
      const input = recordDoseSchema.parse({ ...dose, ...given, givenOn: dob });
      await fx.run((tx) =>
        recordDose(tx, { facilityId: fx.f.facilityId, userId: fx.f.userId }, input, at7pm(dob)),
      );
    }
    await agree(patientId);
    return patientId;
  };
  const run = (at: string) => queueDailyReminders(fx.t.app, fx.f.facilityId, IST(at));
  const lead = (kind: 'followUp' | 'anc', days: number) =>
    fx.run((tx) => writeSetting(tx, fx.f.facilityId, `whatsapp.${kind}LeadDays`, days));
  const markSent = (patientId: string) =>
    fx.t.owner
      .update(messageOutbox)
      .set({ status: 'sent' })
      .where(eq(messageOutbox.patientId, patientId));
  /** Saving any outbox row of this patient fails until the returned function is called. */
  const breakSaving = async (patientId: string) => {
    await fx.t.owner.execute(
      sql.raw(`
      create function test_fault() returns trigger language plpgsql as
        $$ begin raise exception 'fault for %', new.to_mobile; end $$;
      create trigger test_fault before insert on message_outbox for each row
        when (new.patient_id = '${patientId}') execute function test_fault()`),
    );
    return () => fx.t.owner.execute(sql`drop function test_fault() cascade`);
  };

  it('made up for in the morning, still reminds of a visit that day at 10 am, once', async () => {
    const p = await followUp('2027-04-05');
    expect((await run('2027-04-05T07:00:00')).followUp).toBe(1);
    expect((await run('2027-04-05T07:05:00')).followUp).toBe(0);
    expect((await outbox(p)).map((m) => m.sendAfter)).toEqual([IST('2027-04-05T10:00:00')]);
  });

  it('with lead time 0, made up for after 10 am, is due at once; from 7 pm it is too late', async () => {
    await lead('followUp', 0);
    await lead('anc', 0);
    const [f, a] = [await followUp('2027-05-05'), await ancVisit('2027-05-05')];
    expect(await run('2027-05-05T19:00:00')).toMatchObject({ followUp: 0, anc: 0 });
    expect(await run('2027-05-05T14:00:00')).toMatchObject({ followUp: 1, anc: 1 });
    for (const p of [f, a]) {
      const rows = await outbox(p);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.sendAfter.getTime()).toBeLessThanOrEqual(+IST('2027-05-05T14:00:00'));
    }
  });

  it('reminds once per visit date, however long ago the reminder was sent', async () => {
    // Far ahead of the database clock, so that these rows (created today) are old at every run.
    await lead('followUp', 7);
    await lead('anc', 0);
    const [f, a] = [await followUp('2060-06-10'), await ancVisit('2060-06-10')];
    expect((await run('2060-06-02T19:00:00')).followUp).toBe(1);
    await markSent(f);
    expect(await run('2060-06-10T07:00:00')).toMatchObject({ followUp: 0, anc: 1 });
    await markSent(a);
    expect(await run('2060-06-10T07:05:00')).toMatchObject({ followUp: 0, anc: 0 });
    // The next visit of the same pregnancy gets its own reminder.
    await fx.t.owner
      .update(pregnancy)
      .set({ bookingDate: '2060-05-20' })
      .where(eq(pregnancy.patientId, a));
    expect((await run('2060-06-16T19:00:00')).anc).toBe(1);
    await lead('followUp', 1);
  });

  it('one follow-up that cannot be saved: the others are queued, the retry adds only that one', async () => {
    const [bad, ...good] = [
      await followUp('2027-07-05'),
      await followUp('2027-07-05'),
      await followUp('2027-07-05'),
    ];
    const repair = await breakSaving(bad);
    const err = await queueDailyRemindersAll(fx.t.app, at7pm('2027-07-03')).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ReminderRunError);
    expect(err).toMatchObject({ failed: { followUp: 1, anc: 0, vaccine: 0, other: 0 } });
    expect((err as Error).cause).toBeUndefined();
    const [p] = await fx.t.owner.select().from(patient).where(eq(patient.id, bad));
    for (const secret of [p!.fullName, p!.mobile!, bad, 'insert into'])
      expect(inspect(err, { depth: null })).not.toContain(secret);
    for (const g of good) expect(await outbox(g)).toHaveLength(1);
    expect(await outbox(bad)).toHaveLength(0);
    await repair();
    expect((await run('2027-07-03T19:02:00')).followUp).toBe(1);
    for (const x of [bad, ...good]) expect(await outbox(x)).toHaveLength(1);
  });

  it('one vaccine reminder that cannot be saved: same, and a sent one is not repeated', async () => {
    const [bad, good] = [await child('2027-07-20'), await child('2027-07-20')];
    const repair = await breakSaving(bad);
    // Due on 31 Aug, 2 days ahead: the 30 Aug run is late, so the message leaves at once.
    await expect(run('2027-08-30T08:30:00')).rejects.toMatchObject({ failed: { vaccine: 1 } });
    expect(await outbox(good)).toHaveLength(1);
    await markSent(good);
    await repair();
    expect((await run('2027-08-30T08:32:00')).vaccine).toBe(1);
    expect(await outbox(bad)).toHaveLength(1);
    expect(await outbox(good)).toHaveLength(1);
  });

  it('a list that cannot be read is a failure too, without the query in the error', async () => {
    await fx.t.owner.execute(sql`alter table clinical_note rename to clinical_note_gone`);
    try {
      const err = await queueDailyRemindersAll(fx.t.app, at7pm('2027-09-01')).catch(String);
      expect(err).toBe(
        'ReminderRunError: reminders not queued: follow-up 1, ANC 0, vaccine 0, other 0',
      );
    } finally {
      await fx.t.owner.execute(sql`alter table clinical_note_gone rename to clinical_note`);
    }
  });
});
