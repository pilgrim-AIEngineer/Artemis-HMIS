/**
 * The 7 pm reminder run (MSG-01, docs/01 §2, docs/21 §3): looks at what is coming up and queues
 * the follow-up and ANC reminders for 10 am the next morning (vaccine reminders have their own
 * scheduling in `refreshVaccineReminder`). A reminder is queued for the day that is its lead time
 * before the visit, so the run at 7 pm of day D queues the visits of day D + 1 + lead, to go out at
 * 10:00 on D + 1: never in quiet hours. A run that was missed is made up for later (the job is sent
 * again when the worker starts): any run works for the latest 7 pm that has passed, so before 7 pm
 * it still covers today's visits. Idempotent: one reminder per visit date.
 */
import {
  addDays,
  formatDate,
  istDateString,
  parseIsoDate,
  reminderInstant,
  toIsoDate,
} from '@hmis/shared';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { clinicalNote, doctorProfile, encounter, messageOutbox, patient } from '../schema';
import { activePregnancies } from './anc';
import type { Db } from './client';
import { enqueueMessage, activeFacilityIds } from './messaging';
import { refreshDueVaccineReminders } from './paeds';
import { readSettings } from './settings';
import { withTx } from './tx';

const plus = (date: string, days: number) => toIsoDate(addDays(parseIsoDate(date), days));
/** The run is due at 19:00 (`REMINDER_DAILY_CRON` in the worker). */
const RUN_DUE_MS = 19 * 60 * 60 * 1000;
const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

export interface ReminderRun {
  followUp: number;
  anc: number;
  vaccine: number;
}

/**
 * Some reminders could not be queued; the others were. Holds the count only, never the original
 * error: a database error quotes the row, and pg-boss stores what a job throws (AGENTS.md rule 15).
 */
export class ReminderRunError extends Error {
  constructor(readonly failed: number) {
    super(`${failed} reminder(s) could not be queued`);
    this.name = 'ReminderRunError';
  }
}

/** One facility's run. Tries every reminder, then throws if one failed, so that the job is retried. */
export async function queueDailyReminders(
  db: Db,
  facilityId: string,
  now: Date,
): Promise<ReminderRun> {
  const cfg = await readSettings(db, facilityId, [
    'whatsapp.enabled',
    'whatsapp.followUpLeadDays',
    'whatsapp.ancLeadDays',
  ]);
  const out: ReminderRun = { followUp: 0, anc: 0, vaccine: 0 };
  if (!cfg['whatsapp.enabled']) return out;
  let failed = 0;
  // The day after the latest 7 pm: today when a missed run is made up for before 7 pm. Its 10:00
  // may have passed, then the message is due at once.
  const tomorrow = plus(istDateString(new Date(now.getTime() - RUN_DUE_MS)), 1);
  const sendAfter = reminderInstant(tomorrow);
  // Visits from `tomorrow` up to the normal target are in the window: a run that did not happen
  // (power cut, restart) leaves its visits to the next run. Earlier visits are not reminded.
  const followUpTarget = plus(tomorrow, cfg['whatsapp.followUpLeadDays']);
  // The visit date is part of the match: the next ANC visit of the same pregnancy is a new reminder.
  const alreadyReminded = async (
    patientId: string,
    kind: string,
    entityId: string,
    date: string,
  ) => {
    const [row] = await db
      .select({ id: messageOutbox.id })
      .from(messageOutbox)
      .where(
        and(
          eq(messageOutbox.facilityId, facilityId),
          eq(messageOutbox.patientId, patientId),
          eq(messageOutbox.templateKind, kind),
          eq(messageOutbox.entityId, entityId),
          sql`${messageOutbox.variables}->>'date' = ${formatDate(date)}`,
        ),
      )
      .limit(1);
    return !!row;
  };

  const notes = await db
    .select({
      id: clinicalNote.id,
      patientId: clinicalNote.patientId,
      patientName: patient.fullName,
      date: clinicalNote.followUpDate,
      doctorName: doctorProfile.displayName,
    })
    .from(clinicalNote)
    .innerJoin(patient, eq(patient.id, clinicalNote.patientId))
    .innerJoin(encounter, eq(encounter.id, clinicalNote.encounterId))
    .leftJoin(doctorProfile, eq(doctorProfile.id, encounter.doctorId))
    .where(
      and(
        eq(clinicalNote.facilityId, facilityId),
        eq(clinicalNote.status, 'final'),
        gte(clinicalNote.followUpDate, tomorrow),
        lte(clinicalNote.followUpDate, followUpTarget),
      ),
    );
  for (const n of notes) {
    try {
      if (await alreadyReminded(n.patientId, 'follow_up', n.id, n.date!)) continue;
      const r = await withTx({ db, userId: null, facilityId }, (tx) =>
        enqueueMessage(
          tx,
          {
            facilityId,
            patientId: n.patientId,
            kind: 'follow_up',
            entityId: n.id,
            sendAfter,
            variables: {
              patientName: n.patientName,
              doctorName: n.doctorName ?? '',
              date: formatDate(n.date!),
            },
          },
          now,
        ),
      );
      if (r.id) out.followUp += 1;
    } catch {
      // One bad row must not drop the rest of the run; the retry picks it up.
      failed += 1;
    }
  }

  const target = plus(tomorrow, cfg['whatsapp.ancLeadDays']);
  const pregnancies = await activePregnancies(
    db,
    { facilityId, userId: SYSTEM_USER, mtp: { view: false, edit: false } },
    now,
  );
  for (const p of pregnancies) {
    const date = p.nextVisit?.date;
    if (!date || date < tomorrow || date > target) continue;
    try {
      if (await alreadyReminded(p.patientId, 'anc_reminder', p.id, date)) continue;
      const r = await withTx({ db, userId: null, facilityId }, (tx) =>
        enqueueMessage(
          tx,
          {
            facilityId,
            patientId: p.patientId,
            kind: 'anc_reminder',
            entityId: p.id,
            sendAfter,
            variables: { patientName: p.fullName, date: formatDate(date) },
          },
          now,
        ),
      );
      if (r.id) out.anc += 1;
    } catch {
      failed += 1;
    }
  }

  const vaccine = await refreshDueVaccineReminders(db, facilityId, now, tomorrow);
  out.vaccine = vaccine.queued;
  failed += vaccine.failed;
  if (failed > 0) throw new ReminderRunError(failed);
  return out;
}

/**
 * The run for every active facility (the `reminder.daily` job). One that fails does not stop the
 * others. Throws nothing but a `ReminderRunError`.
 */
export async function queueDailyRemindersAll(
  db: Db,
  now: Date,
): Promise<Record<string, ReminderRun>> {
  const out: Record<string, ReminderRun> = {};
  let failed = 0;
  const facilities = await activeFacilityIds(db).catch(() => {
    throw new ReminderRunError(1);
  });
  for (const f of facilities) {
    try {
      out[f] = await queueDailyReminders(db, f, now);
    } catch (e) {
      failed += e instanceof ReminderRunError ? e.failed : 1;
    }
  }
  if (failed > 0) throw new ReminderRunError(failed);
  return out;
}
