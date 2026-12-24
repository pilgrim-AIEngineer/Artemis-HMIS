import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { enqueueMessage, setTemplatesApproved, writeSetting, type EnqueueInput } from '@hmis/db';
import { document, messageOutbox, patientConsent } from '@hmis/db/schema';
import { IST, setupOpdFixture, type OpdFixture } from '@hmis/db/testing/opd';
import { createLogger } from '@hmis/shared/logger';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { FakeProvider } from '../messaging/fake';
import { MetaCloudProvider } from '../messaging/meta';
import { alertSinksFromEnv } from '../ops/alerts';
import { JOBS } from './index';
import { createRefusalAlerter, OUTBOX_WHATSAPP_QUEUE, processOutbox } from './outbox-whatsapp';
import { REMINDER_DAILY_QUEUE } from './reminder-daily';

let fx: OpdFixture;
const NOW = IST('2026-10-26T11:00:00');
const minutes = (n: number) => n * 60_000;
const hours = (n: number) => n * 3_600_000;
const logger = createLogger('test');

beforeAll(async () => {
  fx = await setupOpdFixture(inject('testPgAdminUrl'));
  await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', true));
});
afterAll(async () => {
  await fx.t.close();
});

const drain = (provider: FakeProvider, at: Date) =>
  processOutbox({
    db: fx.t.app,
    filesDir: '/nonexistent',
    logger,
    providerFor: () => provider,
    now: () => at,
  });

async function queued(over: Partial<EnqueueInput> = {}) {
  const patientId = await fx.newPatient();
  await fx.run((tx) =>
    tx.insert(patientConsent).values({
      id: uuidv7(),
      facilityId: fx.f.facilityId,
      patientId,
      kind: 'whatsapp',
      granted: true,
      at: NOW,
      method: 'verbal_recorded',
    }),
  );
  const r = await fx.run((tx) =>
    enqueueMessage(
      tx,
      {
        facilityId: fx.f.facilityId,
        patientId,
        kind: 'receipt',
        entityId: uuidv7(),
        variables: { amount: '₹500.00', receiptNo: 'RC/26-27/000001', date: '26-Oct-2026' },
        sendAfter: NOW,
        ...over,
      },
      NOW,
    ),
  );
  return { patientId, id: r.id! };
}
const row = async (id: string) =>
  (await fx.t.app.select().from(messageOutbox).where(eq(messageOutbox.id, id)))[0]!;

describe('worker outbox.whatsapp (MSG-01)', () => {
  it('is registered with its sibling reminder.daily job', () => {
    const names = JOBS.map((j) => j.name);
    expect(names).toContain(OUTBOX_WHATSAPP_QUEUE);
    expect(names).toContain(REMINDER_DAILY_QUEUE);
  });

  it('sends a due message once, with the hospital name filled in, and records the provider id', async () => {
    const p = new FakeProvider();
    const m = await queued();
    await drain(p, NOW);
    const sent = p.sent.filter((s) => s.to === '919876500000');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: 'template',
      templateName: 'hmis_receipt_hi',
      language: 'hi',
    });
    expect(sent[0]!.params).toEqual([
      expect.any(String),
      '₹500.00',
      'RC/26-27/000001',
      '26-Oct-2026',
    ]);
    expect(sent[0]!.params![0]).not.toBe('-');
    expect(await row(m.id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      providerMessageId: sent[0]!.providerMessageId,
    });
    // Draining again does not send it again.
    const before = p.calls;
    await drain(p, new Date(NOW.getTime() + minutes(5)));
    expect(p.calls).toBe(before);
  });

  it('two workers draining at the same time send each message once', async () => {
    const p = new FakeProvider();
    const ids = await Promise.all([queued(), queued(), queued()]);
    await Promise.all([drain(p, NOW), drain(p, NOW)]);
    expect(p.calls).toBe(3);
    for (const m of ids) expect((await row(m.id)).status).toBe('sent');
  });

  it('a retry after a crash between sending and saving does not send a second message', async () => {
    const p = new FakeProvider();
    const m = await queued();
    await drain(p, NOW);
    expect(p.sent).toHaveLength(1);
    // The worker died before `sent` was saved: the claim expires and the row is queued again.
    await fx.t.owner
      .update(messageOutbox)
      .set({ status: 'queued', providerMessageId: null, sentAt: null })
      .where(eq(messageOutbox.id, m.id));
    await drain(p, new Date(NOW.getTime() + minutes(20)));
    expect(p.calls).toBe(2);
    expect(p.sent).toHaveLength(1);
    expect((await row(m.id)).providerMessageId).toBe(p.sent[0]!.providerMessageId);
  });

  it('retries a temporary error with backoff and sends when the internet is back', async () => {
    const p = new FakeProvider().failNext(2);
    const m = await queued();
    const r1 = await drain(p, NOW);
    expect(r1).toMatchObject({ retried: 1, sent: 0 });
    const a = await row(m.id);
    expect(a).toMatchObject({ status: 'queued', attempts: 1, lastError: 'fake:unavailable' });
    expect(a.sendAfter.getTime() - NOW.getTime()).toBe(minutes(1));
    // Not yet due: nothing is tried.
    await drain(p, new Date(NOW.getTime() + minutes(0.5)));
    expect(p.calls).toBe(1);
    const t2 = a.sendAfter;
    await drain(p, t2);
    const b = await row(m.id);
    expect(b).toMatchObject({ status: 'queued', attempts: 2 });
    expect(b.sendAfter.getTime() - t2.getTime()).toBe(minutes(2));
    const r3 = await drain(p, b.sendAfter);
    expect(r3.sent).toBe(1);
    expect(await row(m.id)).toMatchObject({ status: 'sent', attempts: 3, lastError: null });
  });

  it('gives up after 48 hours of failures and marks the message failed', async () => {
    const p = new FakeProvider().failForever();
    const m = await queued();
    let at = NOW;
    for (let i = 0; i < 200; i += 1) {
      await drain(p, at);
      const r = await row(m.id);
      if (r.status === 'failed') break;
      expect(r.status).toBe('queued');
      at = r.sendAfter;
    }
    const last = await row(m.id);
    expect(last.status).toBe('failed');
    expect(last.lastError).toBe('fake:down');
    expect(at.getTime() - NOW.getTime()).toBeGreaterThan(hours(44));
    expect(at.getTime() - NOW.getTime()).toBeLessThanOrEqual(hours(48));
    expect(p.sent).toHaveLength(0);
    // A failed message is not picked up again.
    const calls = p.calls;
    await drain(p, new Date(at.getTime() + hours(5)));
    expect(p.calls).toBe(calls);
  });

  it('fails a permanent error (bad number, rejected template) at once', async () => {
    const p = new FakeProvider().failNext(1, false, 'meta:400:131026');
    const m = await queued();
    const r = await drain(p, NOW);
    expect(r.failed).toBe(1);
    expect(await row(m.id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: 'meta:400:131026',
    });
  });

  it('never sends after the consent was withdrawn', async () => {
    const p = new FakeProvider();
    const m = await queued();
    await fx.run((tx) =>
      tx.insert(patientConsent).values({
        id: uuidv7(),
        facilityId: fx.f.facilityId,
        patientId: m.patientId,
        kind: 'whatsapp',
        granted: false,
        at: new Date(NOW.getTime() + 1000),
        method: 'verbal_recorded',
      }),
    );
    const r = await drain(p, new Date(NOW.getTime() + minutes(1)));
    expect(r.skippedNoConsent).toBe(1);
    expect(p.calls).toBe(0);
    expect((await row(m.id)).status).toBe('skipped_no_consent');
  });

  it('keeps messages queued while WhatsApp is off', async () => {
    const p = new FakeProvider();
    const m = await queued();
    await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', false));
    await drain(p, NOW);
    expect(p.calls).toBe(0);
    expect((await row(m.id)).status).toBe('queued');
    await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.enabled', true));
    await drain(p, NOW);
    expect((await row(m.id)).status).toBe('sent');
  });

  it('waits for an approved template when the provider needs one, without using attempts', async () => {
    class Strict extends FakeProvider {
      override readonly requiresApprovedTemplates = true;
    }
    const p = new Strict();
    const m = await queued();
    const r = await drain(p, NOW);
    expect(r.deferred).toBeGreaterThanOrEqual(1);
    expect(await row(m.id)).toMatchObject({
      status: 'queued',
      attempts: 0,
      lastError: 'template_not_approved',
    });
    await fx.run((tx) => setTemplatesApproved(tx, fx.f.facilityId, true));
    const later = new Date(NOW.getTime() + minutes(20));
    await drain(p, later);
    expect((await row(m.id)).status).toBe('sent');
  });

  it('keeps messages queued, and does not throw, when the provider cannot be built (no login on this server)', async () => {
    const m = await queued();
    const r = await processOutbox({
      db: fx.t.app,
      filesDir: '/nonexistent',
      logger,
      providerFor: () => {
        throw new Error('meta:not_configured');
      },
      now: () => NOW,
    });
    expect(r.sent).toBe(0);
    expect(await row(m.id)).toMatchObject({ status: 'queued', attempts: 0 });
  });
});

describe('worker outbox.whatsapp when Meta refuses the login or the account', () => {
  // A day later, so that nothing left over from the tests above is in the batch.
  const T = new Date(NOW.getTime() + hours(24));
  const at = (min: number) => new Date(T.getTime() + minutes(min));

  /** The real Meta adapter against a local stub; `answer` gets the call number (0 = first). */
  function metaStub(answer: (n: number, url: string) => { status: number; body: unknown }) {
    const stub = { calls: 0, answer };
    const provider = new MetaCloudProvider({
      phoneNumberId: '1',
      accessToken: 'stub-token',
      fetch: ((url: string) => {
        const { status, body } = stub.answer(stub.calls, url);
        stub.calls += 1;
        return Promise.resolve(new Response(JSON.stringify(body), { status }));
      }) as typeof fetch,
    });
    return { stub, provider };
  }
  const ok = (n: number) => ({ status: 200, body: { messages: [{ id: `wamid.${n}` }] } });
  const refusal = (status: number, code?: number, subcode?: number) => () => ({
    status,
    body: { error: { code, error_subcode: subcode, message: 'secret text about 919876500000' } },
  });
  const drainMeta = (provider: MetaCloudProvider, when: Date, filesDir = '/nonexistent') =>
    processOutbox({
      db: fx.t.app,
      filesDir,
      logger,
      providerFor: () => provider,
      now: () => when,
    });
  const queuedMany = async (n: number, over: Partial<EnqueueInput> = {}) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) ids.push((await queued(over)).id);
    return ids;
  };

  beforeAll(async () => {
    await fx.run((tx) => setTemplatesApproved(tx, fx.f.facilityId, true));
    await drain(new FakeProvider(), T);
  });

  it('keeps every message queued after one call, and sends them all once the login works', async () => {
    const ids = await queuedMany(4);
    // One of them already had a real failed attempt before the login expired.
    const before = await queued();
    await drain(new FakeProvider().failNext(5), T);
    const earlier = await row(before.id);
    expect(earlier).toMatchObject({ status: 'queued', attempts: 1 });
    const fresh = await queuedMany(2);

    const { stub, provider } = metaStub(refusal(401, 190));
    const r = await drainMeta(provider, at(1));
    expect(stub.calls).toBe(1);
    expect(r).toMatchObject({ sent: 0, failed: 0, retried: 0, deferred: 7 });
    for (const id of [...ids, before.id]) {
      expect(await row(id)).toMatchObject({
        status: 'queued',
        attempts: 1,
        firstAttemptAt: T,
        sendAfter: at(16),
        lastError: 'meta:401:190',
      });
    }
    for (const id of fresh) {
      expect(await row(id)).toMatchObject({
        status: 'queued',
        attempts: 0,
        firstAttemptAt: null,
        sendAfter: at(16),
        lastError: 'meta:401:190',
      });
    }

    stub.answer = ok;
    await drainMeta(provider, at(15));
    expect(stub.calls).toBe(1);
    const again = await drainMeta(provider, at(16));
    expect(again).toMatchObject({ sent: 7, failed: 0 });
    for (const id of [...ids, before.id, ...fresh]) expect((await row(id)).status).toBe('sent');
  });

  it('puts back only the rest of the batch when the login dies halfway', async () => {
    await queuedMany(4);
    const { stub, provider } = metaStub((n) => (n < 2 ? ok(n) : refusal(401, 190)()));
    const r = await drainMeta(provider, T);
    expect(stub.calls).toBe(3);
    expect(r).toMatchObject({ sent: 2, deferred: 2, failed: 0, retried: 0 });
    await drain(new FakeProvider(), at(15));
  });

  it('a fault of one message fails only that message', async () => {
    const ids = await queuedMany(4);
    const answers = [refusal(400, 131026), ok, refusal(400, 100), ok];
    const { stub, provider } = metaStub((n) => answers[n]!(n));
    const r = await drainMeta(provider, T);
    expect(stub.calls).toBe(4);
    expect(r).toMatchObject({ sent: 2, failed: 2, deferred: 0 });
    const rows = await Promise.all(ids.map(row));
    expect(rows.map((x) => x.status).sort()).toEqual(['failed', 'failed', 'sent', 'sent']);
  });

  it('still counts attempts and backs off on a rate limit or a server error', async () => {
    const ids = await queuedMany(2);
    const { stub, provider } = metaStub((n) => refusal(n === 0 ? 429 : 503)());
    const r = await drainMeta(provider, T);
    expect(stub.calls).toBe(2);
    expect(r).toMatchObject({ retried: 2, deferred: 0, failed: 0 });
    for (const id of ids)
      expect(await row(id)).toMatchObject({ status: 'queued', attempts: 1, sendAfter: at(1) });
    await drain(new FakeProvider(), at(1));
  });

  it('stops the batch when only the attachment is refused; the text stays sent', async () => {
    const filesDir = await mkdtemp(path.join(tmpdir(), 'outbox-'));
    try {
      await writeFile(path.join(filesDir, 'receipt.pdf'), '%PDF');
      const documentId = uuidv7();
      await fx.t.owner.insert(document).values({
        id: documentId,
        facilityId: fx.f.facilityId,
        kind: 'report_pdf',
        entity: 'receipt',
        entityId: uuidv7(),
        filePath: 'receipt.pdf',
        mime: 'application/pdf',
        sizeBytes: 4,
        sha256: 'd'.repeat(64),
      });
      const ids = await queuedMany(2, { documentId });
      const { stub, provider } = metaStub((n, url) =>
        url.endsWith('/media') ? refusal(401, 190)() : ok(n),
      );
      const r = await drainMeta(provider, T, filesDir);
      expect(stub.calls).toBe(2);
      expect(r).toMatchObject({ sent: 1, deferred: 1, failed: 0 });
      expect(r.account).toEqual({ [fx.f.facilityId]: 'meta:401:190' });
      const statuses = (await Promise.all(ids.map(row))).map((x) => x.status);
      expect(statuses.sort()).toEqual(['queued', 'sent']);
      await drain(new FakeProvider(), at(15));
    } finally {
      await rm(filesDir, { recursive: true, force: true });
    }
  });

  it('alerts once per repeat interval, closes on a sent message, and leaks nothing', async () => {
    const posted: string[] = [];
    const alertRefusal = createRefusalAlerter(
      alertSinksFromEnv({
        OPS_ALERT_WEBHOOK_URL: 'https://hooks.example/x',
        OPS_ALERT_REPEAT_HOURS: '2',
      }),
    );
    const logged = [vi.spyOn(logger, 'info'), vi.spyOn(logger, 'warn')];
    const { stub, provider } = metaStub(refusal(401, 190));
    const tick = async (min: number) => {
      const run = await drainMeta(provider, at(min));
      await alertRefusal(run, {
        logger,
        now: at(min),
        fetchImpl: ((_url: string, init: RequestInit) => {
          posted.push(init.body as string);
          return Promise.resolve(new Response('ok'));
        }) as typeof fetch,
      });
    };

    await queuedMany(2);
    // Two hours of the every-minute job: most runs have nothing due, none may re-open the alert.
    for (let min = 0; min < 120; min += 1) await tick(min);
    expect(stub.calls).toBe(8);
    expect(posted).toHaveLength(1);
    await tick(120);
    expect(posted).toHaveLength(2);

    const { alerts, text } = JSON.parse(posted[0]!) as {
      alerts: { code: string; message: string }[];
      text: string;
    };
    expect(alerts.map((a) => a.code)).toEqual(['whatsapp.refused']);
    expect(text).toMatch(/login or account needs attention \(error meta:401:190\)/);
    const everything = JSON.stringify([posted, logged.map((l) => l.mock.calls)]);
    for (const secret of ['stub-token', '9876500000', 'secret text', '₹500'])
      expect(everything).not.toContain(secret);

    // Messages go out again, then the login dies once more: that is a new problem, told at once.
    stub.answer = ok;
    await tick(135);
    await queuedMany(1, { sendAfter: at(136) });
    stub.answer = refusal(403);
    await tick(136);
    expect(posted).toHaveLength(3);
    expect(posted[2]).toContain('meta:403');
    await drain(new FakeProvider(), at(200));
  });

  it('the scheduled job sends the alert to the configured webhook', async () => {
    vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '1');
    vi.stubEnv('WHATSAPP_ACCESS_TOKEN', 'stub-token');
    vi.stubEnv('OPS_ALERT_WEBHOOK_URL', 'https://hooks.example/x');
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(url);
      return Promise.resolve(
        url.startsWith('https://hooks.example')
          ? new Response('ok')
          : new Response(JSON.stringify({ error: { code: 190 } }), { status: 401 }),
      );
    });
    try {
      await fx.run((tx) => writeSetting(tx, fx.f.facilityId, 'whatsapp.provider', 'meta'));
      // The job uses the real clock, and reads the alert sinks when its module loads.
      const m = await queued({ sendAfter: new Date(Date.now() - minutes(1)) });
      vi.resetModules();
      const { outboxWhatsappJob } = await import('./outbox-whatsapp');
      await outboxWhatsappJob.handle(
        {},
        { db: fx.t.app, filesDir: '/nonexistent', logger, jobId: 'j1' },
      );
      expect(urls).toEqual([
        'https://graph.facebook.com/v21.0/1/messages',
        'https://hooks.example/x',
      ]);
      expect(await row(m.id)).toMatchObject({ status: 'queued', attempts: 0 });
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
