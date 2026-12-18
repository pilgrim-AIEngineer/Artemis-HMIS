/**
 * OPD bills and payments (BIL-01, BIL-02, docs/12 §2–3). Every function runs inside the caller's
 * transaction (`withTx`); the money mutations take a client `idempotencyKey` and go through
 * `runIdempotent`, so a double click, a retry after a timeout or two racing submits of the same
 * key give one result (AGENTS.md rule 9).
 *
 * Concurrency: the encounter row is locked before the bill row (the same order as visit
 * cancellation), then the bill row is held `FOR UPDATE` for the rest of the transaction, so two
 * cashiers collecting on one bill are serialised and the second sees the reduced balance (no
 * overpayment, docs/12 §9). Totals are recomputed from the active lines with the shared
 * `computeBill`; the DB re-checks every invariant (migration 0015).
 */
import {
  allocateDiscounts,
  billHeaderTotals,
  discountWithinLimit,
  effectiveDiscountLimit,
  ROLE_KEYS,
  checkTenders,
  computeGstLine,
  istDateString,
  quantityToMilli,
  addBillLineSchema,
  collectPaymentSchema,
  createOpdBillSchema,
  finalizeBillSchema,
  removeBillLineSchema,
  addOrdersToBillSchema,
  canTransition,
  type AddBillLineInput,
  type AddOrdersToBillInput,
  type BillStatus,
  type CollectPaymentInput,
  type CreateOpdBillInput,
  type FinalizeBillInput,
  type OrderKind,
  type PaymentMode,
  type RemoveBillLineInput,
  type Tender,
  formatDate,
  receiptVariables,
} from '@hmis/shared';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';
import {
  appUser,
  approval,
  bill,
  clinicalOrder,
  billDiscount,
  billLine,
  creditNote,
  doctorProfile,
  encounter,
  labPanel,
  opdToken,
  patient,
  payment,
  reasonCode,
  service,
} from '../schema';
import type { Db } from './client';
import { runIdempotent } from './idempotency';
import { enqueueMessage } from './messaging';
import { getRate } from './masters';
import { allocateNumber } from './number-series';
import { advanceToken } from './queue';
import { loadUserAccess } from './rbac';
import { readSettings } from './settings';
import type { Tx } from './tx';
import { issueToken, type Actor } from './visits';

export type Queryable = Db | Tx;
export type BillRow = typeof bill.$inferSelect;

export type BillingErrorKey =
  | 'billing.billNotFound'
  | 'billing.lineNotFound'
  | 'billing.encounterNotFound'
  | 'billing.encounterNotOpen'
  | 'billing.serviceNotFound'
  | 'billing.noRate'
  | 'billing.notDraft'
  | 'billing.billCancelled'
  | 'billing.empty'
  | 'billing.unpaid'
  | 'billing.belowPaid'
  | 'billing.nothingDue'
  | 'billing.overpayment'
  | 'billing.upiRefRequired'
  | 'billing.finalizeNotAllowed'
  | 'billing.notFinal'
  | 'billing.discountNotFound'
  | 'billing.discountZero'
  | 'billing.reasonNotFound'
  | 'billing.reasonTextRequired'
  | 'billing.approvalRequired'
  | 'billing.approverLimit'
  | 'billing.discountNotAllowed'
  | 'billing.nothingToCredit'
  | 'billing.creditTooLarge'
  | 'billing.refundRequired'
  | 'billing.refundMismatch'
  | 'billing.refundExceedsPaid'
  | 'billing.refundNotDue'
  | 'billing.refundNotAllowed'
  | 'billing.hasPayments';

/** Input / state errors the router turns into i18n keys (docs/02 §7). */
export class BillingInputError extends Error {
  constructor(readonly key: BillingErrorKey) {
    super(key);
    this.name = 'BillingInputError';
  }
}

// ---------------------------------------------------------------- locking and totals

async function lockEncounter(tx: Tx, facilityId: string, encounterId: string) {
  const [enc] = await tx
    .select({
      id: encounter.id,
      status: encounter.status,
      patientId: encounter.patientId,
      payerId: encounter.payerId,
      tariffId: encounter.tariffId,
      doctorId: encounter.doctorId,
      visitDate: encounter.visitDate,
      type: encounter.type,
    })
    .from(encounter)
    .where(and(eq(encounter.id, encounterId), eq(encounter.facilityId, facilityId)))
    .for('update');
  return enc ?? null;
}

/** Locks encounter then bill (fixed order, see the file comment). */
export async function lockBill(tx: Tx, facilityId: string, billId: string): Promise<BillRow> {
  const [peek] = await tx
    .select({ encounterId: bill.encounterId })
    .from(bill)
    .where(and(eq(bill.id, billId), eq(bill.facilityId, facilityId)));
  if (!peek) throw new BillingInputError('billing.billNotFound');
  await lockEncounter(tx, facilityId, peek.encounterId);
  const [row] = await tx.select().from(bill).where(eq(bill.id, billId)).for('update');
  if (!row) throw new BillingInputError('billing.billNotFound');
  return row;
}

export const requireDraft = (b: BillRow) => {
  if (b.status === 'cancelled') throw new BillingInputError('billing.billCancelled');
  if (b.status !== 'draft') throw new BillingInputError('billing.notDraft');
};

/**
 * A discount granted within its grantor's limit (no approval row) was checked against the gross
 * of that moment. When lines go away the gross shrinks, so the kept rupee amount may now exceed
 * the limit: scale the bill-level discount down to what the grantor may still give (BIL-03).
 * Discounts that carry an approval were approved as an amount and are left alone.
 */
async function capUnapprovedDiscount(
  tx: Tx,
  b: BillRow,
  stored: { id: string; amountPaise: bigint }[],
  discounts: { billLineId: string | null; approvalId: string | null; createdBy: string | null }[],
  lineDiscounts: Map<string, bigint>,
  billLevel: bigint,
): Promise<bigint> {
  if (billLevel <= 0n) return billLevel;
  const top = discounts.find((d) => !d.billLineId);
  if (!top || top.approvalId || !top.createdBy || discounts.some((d) => d.approvalId)) {
    return billLevel;
  }
  const gross = stored.reduce((a, l) => a + l.amountPaise, 0n);
  const { perLine } = allocateDiscounts(stored, lineDiscounts, billLevel);
  let total = 0n;
  for (const v of perLine.values()) total += v;
  const access = await loadUserAccess(tx, top.createdBy);
  const cfg = await readSettings(tx, b.facilityId, ['billing.discountLimits']);
  const roleKeys: readonly string[] = ROLE_KEYS;
  const limit = effectiveDiscountLimit(
    cfg['billing.discountLimits'],
    access.roles.filter((r): r is (typeof ROLE_KEYS)[number] => roleKeys.includes(r)),
  );
  if (discountWithinLimit(limit, total, gross)) return billLevel;
  // Largest whole-bill total the limit allows, then take the excess off the bill-level part.
  let allowed =
    limit.maxPercentBp === null ? total : (gross * BigInt(limit.maxPercentBp)) / 10_000n;
  if (limit.maxAmountPaise !== null && allowed > BigInt(limit.maxAmountPaise)) {
    allowed = BigInt(limit.maxAmountPaise);
  }
  const excess = total - allowed;
  return excess >= billLevel ? 0n : billLevel - excess;
}

/**
 * Rewrites the header of a draft from its active lines (docs/04 §15.1) and returns it. A draft
 * that already holds payments may not drop below them (refunds are BIL-04).
 */
export async function recomputeBill(tx: Tx, b: BillRow): Promise<BillRow> {
  const stored = await tx
    .select({
      id: billLine.id,
      unitRatePaise: billLine.unitRatePaise,
      qty: billLine.qty,
      amountPaise: billLine.amountPaise,
      discountPaise: billLine.discountPaise,
      gstRateBp: billLine.gstRateBp,
      isExempt: billLine.isExempt,
      sacHsn: billLine.sacHsn,
    })
    .from(billLine)
    .where(and(eq(billLine.billId, b.id), eq(billLine.status, 'active')));
  const discounts = await tx
    .select({
      billLineId: billDiscount.billLineId,
      amountPaise: billDiscount.amountPaise,
      approvalId: billDiscount.approvalId,
      createdBy: billDiscount.createdBy,
    })
    .from(billDiscount)
    .where(and(eq(billDiscount.billId, b.id), eq(billDiscount.status, 'active')));
  // BIL-03: the approved discounts decide every line's discount (capped when lines were removed).
  const lineDiscounts = new Map<string, bigint>();
  let billLevel = 0n;
  for (const d of discounts) {
    if (d.billLineId) lineDiscounts.set(d.billLineId, d.amountPaise);
    else billLevel = d.amountPaise;
  }
  billLevel = await capUnapprovedDiscount(tx, b, stored, discounts, lineDiscounts, billLevel);
  const { perLine } = allocateDiscounts(stored, lineDiscounts, billLevel);
  const lines = [];
  for (const l of stored) {
    const discountPaise = perLine.get(l.id) ?? 0n;
    if (discountPaise !== l.discountPaise) {
      const g = computeGstLine({
        ratePaise: l.unitRatePaise,
        qtyMilli: quantityToMilli(l.qty),
        discountPaise,
        gstRateBp: l.gstRateBp,
        isExempt: l.isExempt,
        hsnSac: l.sacHsn,
      });
      await tx
        .update(billLine)
        .set({
          discountPaise,
          taxablePaise: g.taxablePaise,
          cgstPaise: g.cgstPaise,
          sgstPaise: g.sgstPaise,
          patientSharePaise: g.totalPaise,
        })
        .where(eq(billLine.id, l.id));
    }
    lines.push({ ...l, discountPaise });
  }
  const cfg = await readSettings(tx, b.facilityId, ['billing.roundToRupee']);
  const t = billHeaderTotals(lines, { roundToRupee: cfg['billing.roundToRupee'] });
  if (t.patientSharePaise < b.paidPaise) throw new BillingInputError('billing.belowPaid');
  const [updated] = await tx
    .update(bill)
    .set({
      grossPaise: t.grossPaise,
      discountPaise: t.discountPaise,
      taxablePaise: t.taxablePaise,
      cgstPaise: t.cgstPaise,
      sgstPaise: t.sgstPaise,
      roundOffPaise: t.roundOffPaise,
      netPaise: t.netPaise,
      payerSharePaise: t.payerSharePaise,
      patientSharePaise: t.patientSharePaise,
      balancePaise: t.patientSharePaise - b.creditedPaise - b.paidPaise,
    })
    .where(eq(bill.id, b.id))
    .returning();
  return updated!;
}

// ---------------------------------------------------------------- lines

interface PricedService {
  id: string;
  name: string;
  nameHi: string | null;
  sacCode: string | null;
  gstRateBp: number;
  isExempt: boolean;
  rateId: string;
  ratePaise: bigint;
}

/** The service priced in the bill's tariff on `on` (docs/12 §1: missing rate → no line). */
async function priceService(
  tx: Tx,
  b: Pick<BillRow, 'facilityId' | 'tariffId'>,
  serviceId: string,
  on: string,
  /** The visit's consultation was already accepted by `consultationFee`; only `status` matters. */
  requireActiveFlag = true,
): Promise<PricedService> {
  const [svc] = await tx
    .select({
      id: service.id,
      name: service.name,
      nameHi: service.nameHi,
      sacCode: service.sacCode,
      gstRateBp: service.defaultGstRateBp,
      isExempt: service.isExempt,
    })
    .from(service)
    .where(
      and(
        eq(service.id, serviceId),
        eq(service.facilityId, b.facilityId),
        eq(service.status, 'active'),
        requireActiveFlag ? eq(service.isActive, true) : undefined,
      ),
    );
  if (!svc) throw new BillingInputError('billing.serviceNotFound');
  const rate = await getRate(tx, {
    facilityId: b.facilityId,
    serviceId,
    tariffId: b.tariffId,
    on,
  });
  if (!rate) throw new BillingInputError('billing.noRate');
  return { ...svc, rateId: rate.id, ratePaise: rate.ratePaise };
}

/** Inserts a priced line (rate snapshot on the line) at the next `seq`. */
async function insertLine(
  tx: Tx,
  b: BillRow,
  svc: PricedService,
  qty: string,
  serviceDate: string,
  performedByDoctorId: string | null,
  clinicalOrderId: string | null = null,
): Promise<string> {
  const g = computeGstLine({
    ratePaise: svc.ratePaise,
    qtyMilli: quantityToMilli(qty),
    gstRateBp: svc.gstRateBp,
    isExempt: svc.isExempt,
    hsnSac: svc.sacCode,
  });
  const [last] = await tx
    .select({ seq: max(billLine.seq) })
    .from(billLine)
    .where(eq(billLine.billId, b.id));
  const id = uuidv7();
  await tx.insert(billLine).values({
    id,
    facilityId: b.facilityId,
    billId: b.id,
    seq: (last?.seq ?? 0) + 1,
    source: 'service',
    serviceId: svc.id,
    serviceRateId: svc.rateId,
    description: svc.name,
    descriptionHi: svc.nameHi,
    qty,
    unitRatePaise: svc.ratePaise,
    amountPaise: g.grossPaise,
    discountPaise: g.discountPaise,
    sacHsn: svc.sacCode,
    gstRateBp: g.gstRateBp,
    isExempt: svc.isExempt,
    taxablePaise: g.taxablePaise,
    cgstPaise: g.cgstPaise,
    sgstPaise: g.sgstPaise,
    payerSharePaise: 0n,
    patientSharePaise: g.totalPaise,
    serviceDate,
    performedByDoctorId,
    clinicalOrderId,
  });
  return id;
}

// ---------------------------------------------------------------- create

/**
 * Draft OPD bill of a visit with its consultation line (docs/12 §2), inside the visit's own
 * transaction. `consultation` is null when the visit has no priced consultation (no rule, no rate):
 * the draft starts empty and the screen says the fee is not set.
 */
export async function createOpdBillForVisit(
  tx: Tx,
  actor: Actor,
  enc: {
    id: string;
    patientId: string;
    payerId: string;
    tariffId: string;
    doctorId: string;
    visitDate: string;
  },
  consultation: { serviceId: string } | null,
): Promise<string> {
  const billId = uuidv7();
  const [b] = await tx
    .insert(bill)
    .values({
      id: billId,
      facilityId: actor.facilityId,
      kind: 'opd',
      encounterId: enc.id,
      patientId: enc.patientId,
      payerId: enc.payerId,
      tariffId: enc.tariffId,
      status: 'draft',
      billDate: enc.visitDate,
    })
    .returning();
  if (consultation) {
    const svc = await priceService(tx, b!, consultation.serviceId, enc.visitDate, false);
    await insertLine(tx, b!, svc, '1', enc.visitDate, enc.doctorId);
    await recomputeBill(tx, b!);
  }
  return billId;
}

export interface BillRef {
  billId: string;
}

/**
 * Opens the draft OPD bill of a visit that has none (visits made before billing existed, or after
 * the previous draft was finalised and more services are needed). Returns the existing draft
 * otherwise. Idempotent by key and by state.
 */
export async function createOpdBill(
  tx: Tx,
  actor: Actor,
  raw: CreateOpdBillInput,
): Promise<BillRef> {
  const { idempotencyKey, ...input } = createOpdBillSchema.parse(raw);
  return runIdempotent(
    tx,
    { ...idemBase(actor), procedure: 'billing.createOpdBill', key: idempotencyKey, payload: input },
    () => openDraftBill(tx, actor, input.encounterId),
  );
}

/**
 * The visit's draft OPD bill, opened when there is none (also used by Rx transcription so that new
 * orders always have a draft to land on, docs/11 §2.4 "billing sees them immediately").
 */
export async function openDraftBill(tx: Tx, actor: Actor, encounterId: string): Promise<BillRef> {
  const enc = await lockEncounter(tx, actor.facilityId, encounterId);
  if (!enc || enc.type !== 'opd') throw new BillingInputError('billing.encounterNotFound');
  if (enc.status !== 'open') throw new BillingInputError('billing.encounterNotOpen');
  const [draft] = await tx
    .select({ id: bill.id })
    .from(bill)
    .where(and(eq(bill.encounterId, enc.id), eq(bill.kind, 'opd'), eq(bill.status, 'draft')));
  if (draft) return { billId: draft.id };
  const [anyBill] = await tx
    .select({ id: bill.id })
    .from(bill)
    .where(and(eq(bill.encounterId, enc.id), ne(bill.status, 'cancelled')))
    .limit(1);
  const [e] = await tx
    .select({ serviceId: encounter.consultationServiceId, basis: encounter.feeBasis })
    .from(encounter)
    .where(eq(encounter.id, enc.id));
  // The consultation goes on the first bill of the visit only.
  const consultation =
    !anyBill && e?.serviceId && e.basis === 'tariff' ? { serviceId: e.serviceId } : null;
  return { billId: await createOpdBillForVisit(tx, actor, enc, consultation) };
}

export const idemBase = (actor: Actor) => ({ facilityId: actor.facilityId, userId: actor.userId });

export interface BillMutationResult {
  billId: string;
  lineId: string | null;
  netPaise: string;
  balancePaise: string;
}

export const mutationResult = (b: BillRow, lineId: string | null): BillMutationResult => ({
  billId: b.id,
  lineId,
  netPaise: b.netPaise.toString(),
  balancePaise: b.balancePaise.toString(),
});

/** Adds a service from the bill's tariff to a draft (docs/12 §2 "Add service"). */
export async function addBillLine(
  tx: Tx,
  actor: Actor,
  raw: AddBillLineInput,
  now: Date,
): Promise<BillMutationResult> {
  const { idempotencyKey, ...input } = addBillLineSchema.parse(raw);
  return runIdempotent(
    tx,
    { ...idemBase(actor), procedure: 'billing.addLine', key: idempotencyKey, payload: input },
    async () => {
      const b = await lockBill(tx, actor.facilityId, input.billId);
      requireDraft(b);
      const today = istDateString(now);
      const svc = await priceService(tx, b, input.serviceId, today);
      const lineId = await insertLine(tx, b, svc, input.qty, today, null);
      return mutationResult(await recomputeBill(tx, b), lineId);
    },
  );
}

/** Removes a line from a draft: the row is cancelled with a reason, never deleted (rule 4). */
export async function removeBillLine(
  tx: Tx,
  actor: Actor,
  raw: RemoveBillLineInput,
  now: Date,
): Promise<BillMutationResult> {
  const { idempotencyKey, ...input } = removeBillLineSchema.parse(raw);
  return runIdempotent(
    tx,
    { ...idemBase(actor), procedure: 'billing.removeLine', key: idempotencyKey, payload: input },
    async () => {
      const b = await lockBill(tx, actor.facilityId, input.billId);
      requireDraft(b);
      const updated = await tx
        .update(billLine)
        .set({
          status: 'cancelled',
          cancelReason: input.reason ?? 'Removed from draft bill',
          cancelledBy: actor.userId,
          cancelledAt: now,
        })
        .where(
          and(
            eq(billLine.id, input.lineId),
            eq(billLine.billId, b.id),
            eq(billLine.status, 'active'),
          ),
        )
        .returning({ id: billLine.id });
      if (updated.length === 0) throw new BillingInputError('billing.lineNotFound');
      // An order whose line is removed is unbilled again (it stays `ordered`, docs/12 §2).
      await unlinkOrders(tx, [input.lineId]);
      return mutationResult(await recomputeBill(tx, b), input.lineId);
    },
  );
}

// ---------------------------------------------------------------- orders (OPD-04)

/**
 * A draft bill that is voided or cancelled with its visit gives its orders back: they are on no
 * bill again (still `ordered`), so the next draft lists them.
 */
export async function releaseOrdersOfBill(tx: Tx, billId: string): Promise<void> {
  const lines = await tx
    .select({ id: billLine.id })
    .from(billLine)
    .where(eq(billLine.billId, billId));
  await unlinkOrders(
    tx,
    lines.map((l) => l.id),
  );
}

/** Orders of the cancelled / removed lines go back to "not on a bill". */
async function unlinkOrders(tx: Tx, lineIds: string[]) {
  if (lineIds.length === 0) return;
  await tx
    .update(clinicalOrder)
    .set({ billLineId: null })
    .where(and(inArray(clinicalOrder.billLineId, lineIds), eq(clinicalOrder.status, 'ordered')));
}

export interface UnbilledOrder {
  id: string;
  kind: OrderKind;
  serviceId: string;
  name: string;
  nameHi: string | null;
  /** In the bill's tariff today; null = no rate (cannot be added, docs/12 §1). */
  ratePaise: bigint | null;
}

/**
 * Orders of the visit from Rx transcription that are on no bill yet (docs/12 §2: shown pre-ticked
 * on the billing screen). Admission advice has no service and is never billed from here.
 */
export async function unbilledOrders(
  q: Queryable,
  facilityId: string,
  encounterId: string,
  tariffId: string,
  on: string,
): Promise<UnbilledOrder[]> {
  const rows = await q
    .select({
      id: clinicalOrder.id,
      kind: clinicalOrder.kind,
      serviceId: service.id,
      name: service.name,
      nameHi: service.nameHi,
    })
    .from(clinicalOrder)
    .innerJoin(service, eq(service.id, clinicalOrder.serviceId))
    .where(
      and(
        eq(clinicalOrder.facilityId, facilityId),
        eq(clinicalOrder.encounterId, encounterId),
        eq(clinicalOrder.status, 'ordered'),
        isNull(clinicalOrder.billLineId),
      ),
    )
    .orderBy(asc(clinicalOrder.createdAt), asc(clinicalOrder.id));
  const out: UnbilledOrder[] = [];
  for (const r of rows) {
    const rate = await getRate(q, { facilityId, serviceId: r.serviceId, tariffId, on });
    out.push({ ...r, kind: r.kind as OrderKind, ratePaise: rate?.ratePaise ?? null });
  }
  return out;
}

export interface AddOrdersResult extends BillMutationResult {
  added: string[];
  /** Orders left off: no rate in the tariff, or no longer unbilled. */
  skipped: { orderId: string; reason: 'billing.noRate' | 'billing.orderNotUnbilled' }[];
}

/**
 * Puts the ticked orders of the visit on its draft bill (docs/12 §2), each as a priced line that
 * points at its order. An order without a rate is skipped and reported, so the others still go
 * on; the screen says which.
 */
export async function addOrdersToBill(
  tx: Tx,
  actor: Actor,
  raw: AddOrdersToBillInput,
  now: Date,
): Promise<AddOrdersResult> {
  const { idempotencyKey, ...input } = addOrdersToBillSchema.parse(raw);
  return runIdempotent(
    tx,
    { ...idemBase(actor), procedure: 'billing.addOrders', key: idempotencyKey, payload: input },
    async () => {
      const b = await lockBill(tx, actor.facilityId, input.billId);
      requireDraft(b);
      const today = istDateString(now);
      const orders = await tx
        .select()
        .from(clinicalOrder)
        .where(
          and(
            inArray(clinicalOrder.id, input.orderIds),
            eq(clinicalOrder.facilityId, actor.facilityId),
          ),
        )
        .for('update');
      const byId = new Map(orders.map((o) => [o.id, o]));
      const [enc] = await tx
        .select({ doctorId: encounter.doctorId })
        .from(encounter)
        .where(eq(encounter.id, b.encounterId));
      const added: string[] = [];
      const skipped: AddOrdersResult['skipped'] = [];
      let lastLine: string | null = null;
      for (const orderId of input.orderIds) {
        const o = byId.get(orderId);
        if (
          !o ||
          o.encounterId !== b.encounterId ||
          o.status !== 'ordered' ||
          o.billLineId ||
          !o.serviceId
        ) {
          skipped.push({ orderId, reason: 'billing.orderNotUnbilled' });
          continue;
        }
        let svc: PricedService;
        try {
          svc = await priceService(tx, b, o.serviceId, today);
        } catch (err) {
          if (err instanceof BillingInputError && err.key === 'billing.noRate') {
            skipped.push({ orderId, reason: 'billing.noRate' });
            continue;
          }
          throw err;
        }
        lastLine = await insertLine(tx, b, svc, '1', today, enc?.doctorId ?? null, o.id);
        await tx
          .update(clinicalOrder)
          .set({ billLineId: lastLine })
          .where(eq(clinicalOrder.id, o.id));
        added.push(orderId);
      }
      const after = added.length > 0 ? await recomputeBill(tx, b) : b;
      return { ...mutationResult(after, lastLine), added, skipped };
    },
  );
}

/**
 * On finalise: the bill's orders become `billed` (docs/12 §2), and a token waiting at
 * `rx_entered` moves to `billed_orders` once no order of the visit is left unbilled (docs/10 §5).
 */
async function markOrdersBilled(tx: Tx, actor: Actor, b: BillRow, now: Date) {
  const lines = await tx
    .select({ id: billLine.id, orderId: billLine.clinicalOrderId })
    .from(billLine)
    .where(
      and(
        eq(billLine.billId, b.id),
        eq(billLine.status, 'active'),
        isNotNull(billLine.clinicalOrderId),
      ),
    );
  for (const l of lines) {
    await tx
      .update(clinicalOrder)
      .set({ status: 'billed', billLineId: l.id, billedAt: now })
      .where(and(eq(clinicalOrder.id, l.orderId!), eq(clinicalOrder.status, 'ordered')));
  }
  if (lines.length === 0) return;
  const [left] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(clinicalOrder)
    .where(
      and(
        eq(clinicalOrder.encounterId, b.encounterId),
        eq(clinicalOrder.status, 'ordered'),
        isNotNull(clinicalOrder.serviceId),
      ),
    );
  if (left?.n) return;
  const [token] = await tx
    .select({ id: opdToken.id, state: opdToken.queueState })
    .from(opdToken)
    .where(eq(opdToken.encounterId, b.encounterId));
  if (token?.state === 'rx_entered' && canTransition(token.state, 'billed_orders')) {
    await advanceToken(tx, actor, token.id, 'billed_orders', now, 'billed');
  }
}

/**
 * A lab test charged straight at the desk (a walk-in with an outside prescription) has no order.
 * On finalise each such line gets one, so the lab worklist sees every paid test (LAB-02,
 * docs/12 §2). An unbilled order of the visit for the same service is linked rather than doubled.
 * Runs while the bill is still a draft: its lines cannot change afterwards.
 */
async function orderDeskLabLines(tx: Tx, actor: Actor, b: BillRow) {
  // An order records who entered it; a system finalise (no user) leaves desk lines as they are.
  const userId = actor.userId;
  if (!userId) return;
  const rows = await tx
    .select({
      lineId: billLine.id,
      serviceId: service.id,
      labTestId: service.linkedLabTestId,
      panelId: labPanel.id,
    })
    .from(billLine)
    .innerJoin(service, eq(service.id, billLine.serviceId))
    .leftJoin(labPanel, and(eq(labPanel.serviceId, service.id), eq(labPanel.status, 'active')))
    .where(
      and(
        eq(billLine.billId, b.id),
        eq(billLine.status, 'active'),
        isNull(billLine.clinicalOrderId),
        eq(service.category, 'lab'),
      ),
    )
    .orderBy(asc(billLine.createdAt), asc(billLine.id));
  const seen = new Set<string>();
  const lines = rows.filter(
    (r) => (r.labTestId || r.panelId) && !seen.has(r.lineId) && seen.add(r.lineId),
  );
  if (lines.length === 0) return;
  const [enc] = await tx
    .select({ doctorId: encounter.doctorId })
    .from(encounter)
    .where(eq(encounter.id, b.encounterId));
  for (const l of lines) {
    const [live] = await tx
      .select({
        id: clinicalOrder.id,
        status: clinicalOrder.status,
        billLineId: clinicalOrder.billLineId,
      })
      .from(clinicalOrder)
      .where(
        and(
          eq(clinicalOrder.encounterId, b.encounterId),
          eq(clinicalOrder.serviceId, l.serviceId),
          ne(clinicalOrder.status, 'cancelled'),
        ),
      )
      .for('update');
    let orderId: string;
    if (live) {
      // Already charged elsewhere (a second line for the same test): leave the line alone.
      if (live.status !== 'ordered' || live.billLineId) continue;
      orderId = live.id;
      await tx
        .update(clinicalOrder)
        .set({ billLineId: l.lineId })
        .where(eq(clinicalOrder.id, orderId));
    } else {
      orderId = uuidv7();
      await tx.insert(clinicalOrder).values({
        id: orderId,
        facilityId: actor.facilityId,
        encounterId: b.encounterId,
        patientId: b.patientId,
        kind: 'lab',
        serviceId: l.serviceId,
        labTestId: l.labTestId,
        labPanelId: l.panelId,
        orderedBy: enc?.doctorId ?? null,
        enteredBy: userId,
        billLineId: l.lineId,
      });
    }
    await tx.update(billLine).set({ clinicalOrderId: orderId }).where(eq(billLine.id, l.lineId));
  }
}

// ---------------------------------------------------------------- finalise

export interface FinalizeOutcome {
  billNumber: string;
  token: { tokenId: string; tokenNo: number; tokenDate: string } | null;
}

/**
 * Draft → final on the locked row: needs at least one line and, unless `billing.allowOpdCredit`
 * is on, nothing left to pay (docs/12 §2). The bill number comes from `opd_bill` in the same
 * transaction. A fully paid OPD bill releases the visit's token if it is still waiting for the
 * payment (docs/10 §4 step 3).
 */
async function finalizeLocked(
  tx: Tx,
  actor: Actor,
  b: BillRow,
  now: Date,
): Promise<FinalizeOutcome> {
  const [lines] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(billLine)
    .where(and(eq(billLine.billId, b.id), eq(billLine.status, 'active')));
  if (!lines?.n) throw new BillingInputError('billing.empty');
  if (b.balancePaise > 0n) {
    const cfg = await readSettings(tx, actor.facilityId, ['billing.allowOpdCredit']);
    if (!cfg['billing.allowOpdCredit']) throw new BillingInputError('billing.unpaid');
  }
  await orderDeskLabLines(tx, actor, b);
  const num = await allocateNumber(tx, actor.facilityId, 'opd_bill', now);
  await tx
    .update(bill)
    .set({
      status: 'final',
      number: num.formatted,
      billDate: istDateString(now),
      finalizedBy: actor.userId,
      finalizedAt: now,
    })
    .where(eq(bill.id, b.id));
  await markOrdersBilled(tx, actor, b, now);
  const token = b.balancePaise === 0n ? await releaseToken(tx, actor, b.encounterId, now) : null;
  return { billNumber: num.formatted, token };
}

async function releaseToken(tx: Tx, actor: Actor, encounterId: string, now: Date) {
  const [enc] = await tx
    .select({ status: encounter.status, type: encounter.type })
    .from(encounter)
    .where(eq(encounter.id, encounterId));
  if (enc?.status !== 'open' || enc.type !== 'opd') return null;
  const [existing] = await tx
    .select({ id: opdToken.id })
    .from(opdToken)
    .where(eq(opdToken.encounterId, encounterId));
  if (existing) return null;
  return issueToken(tx, actor, encounterId, 'payment', now);
}

export interface FinalizeResult {
  billId: string;
  billNumber: string;
  tokenNo: number | null;
  tokenDate: string | null;
}

export async function finalizeBill(
  tx: Tx,
  actor: Actor,
  raw: FinalizeBillInput,
  now: Date,
): Promise<FinalizeResult> {
  const { idempotencyKey, ...input } = finalizeBillSchema.parse(raw);
  return runIdempotent(
    tx,
    { ...idemBase(actor), procedure: 'billing.finalize', key: idempotencyKey, payload: input },
    async () => {
      const b = await lockBill(tx, actor.facilityId, input.billId);
      requireDraft(b);
      const out = await finalizeLocked(tx, actor, b, now);
      return {
        billId: b.id,
        billNumber: out.billNumber,
        tokenNo: out.token?.tokenNo ?? null,
        tokenDate: out.token?.tokenDate ?? null,
      };
    },
  );
}

// ---------------------------------------------------------------- payments

export interface CollectResult {
  collectionId: string;
  receiptNumber: string;
  billId: string;
  billNumber: string | null;
  billStatus: BillStatus;
  /** Integer paise as strings (the result is stored as JSON for replays). */
  totalPaise: string;
  paidPaise: string;
  balancePaise: string;
  encounterId: string;
  tokenNo: number | null;
  tokenDate: string | null;
}

export interface CollectOptions {
  /** The caller holds `billing.bill.finalize`; needed when this payment settles a draft. */
  mayFinalize: boolean;
}

/**
 * Collects a payment on a bill (BIL-02): cash, UPI (optional UTR), card, or a split across them.
 * One receipt number (`receipt` series, same transaction) for the whole collection; one
 * `payment` row per mode. Partial payments leave a draft open; the payment that clears a draft
 * finalises it and releases the visit's token. Overpayment is refused under the bill row lock.
 */
export async function collectPayment(
  tx: Tx,
  actor: Actor & { workstationId?: string | null },
  raw: CollectPaymentInput,
  now: Date,
  opts: CollectOptions,
): Promise<CollectResult> {
  const { idempotencyKey, ...input } = collectPaymentSchema.parse(raw);
  return runIdempotent(
    tx,
    {
      ...idemBase(actor),
      procedure: 'billing.collectPayment',
      key: idempotencyKey,
      payload: input,
    },
    async () => {
      const b = await lockBill(tx, actor.facilityId, input.billId);
      if (b.status === 'cancelled') throw new BillingInputError('billing.billCancelled');
      const cfg = await readSettings(tx, actor.facilityId, ['billing.upiRefRequired']);
      const rule = cfg['billing.upiRefRequired'];
      const tenders: Tender[] = input.tenders.map((t) =>
        t.mode === 'upi' && rule.mode === 'off' ? { mode: 'upi', amountPaise: t.amountPaise } : t,
      );
      const check = checkTenders(b.balancePaise, tenders, rule);
      if (!check.ok) throw new BillingInputError(check.error);
      const settles = check.totalPaise === b.balancePaise;
      if (settles && b.status === 'draft' && !opts.mayFinalize) {
        throw new BillingInputError('billing.finalizeNotAllowed');
      }

      const receipt = await allocateNumber(tx, actor.facilityId, 'receipt', now);
      const collectionId = uuidv7();
      await tx.insert(payment).values(
        tenders.map((t, i) => ({
          id: i === 0 ? collectionId : uuidv7(),
          facilityId: actor.facilityId,
          number: receipt.formatted,
          collectionId,
          patientId: b.patientId,
          encounterId: b.encounterId,
          billId: b.id,
          kind: 'payment' as const,
          mode: t.mode,
          amountPaise: t.amountPaise,
          upiRef: t.mode === 'upi' ? (t.upiRef ?? null) : null,
          upiPayerName: t.mode === 'upi' ? (t.upiPayerName ?? null) : null,
          cardLast4: t.mode === 'card' ? (t.cardLast4 ?? null) : null,
          cardAuthCode: t.mode === 'card' ? (t.cardAuthCode ?? null) : null,
          receivedBy: actor.userId,
          receivedAt: now,
          workstationId: actor.workstationId ?? null,
          status: 'valid',
          idempotencyKey,
        })),
      );
      const paid = b.paidPaise + check.totalPaise;
      const [after] = await tx
        .update(bill)
        .set({ paidPaise: paid, balancePaise: b.patientSharePaise - b.creditedPaise - paid })
        .where(eq(bill.id, b.id))
        .returning();
      let billNumber = b.number;
      let billStatus = b.status as BillStatus;
      let token: FinalizeOutcome['token'] = null;
      if (b.status === 'draft' && settles) {
        const out = await finalizeLocked(tx, actor, after!, now);
        billNumber = out.billNumber;
        billStatus = 'final';
        token = out.token;
      } else if (settles) {
        token = await releaseToken(tx, actor, b.encounterId, now);
      }
      // MSG-01: the receipt message is a queued row; the worker sends it when it is online.
      const cfgMsg = await readSettings(tx, actor.facilityId, ['whatsapp.sendReceipts']);
      if (cfgMsg['whatsapp.sendReceipts']) {
        await enqueueMessage(
          tx,
          {
            facilityId: actor.facilityId,
            patientId: b.patientId,
            kind: 'receipt',
            entityId: collectionId,
            variables: receiptVariables({
              amountPaise: check.totalPaise,
              receiptNo: receipt.formatted,
              date: formatDate(now),
            }),
          },
          now,
        );
      }
      return {
        collectionId,
        receiptNumber: receipt.formatted,
        billId: b.id,
        billNumber,
        billStatus,
        totalPaise: check.totalPaise.toString(),
        paidPaise: paid.toString(),
        balancePaise: (b.patientSharePaise - b.creditedPaise - paid).toString(),
        encounterId: b.encounterId,
        tokenNo: token?.tokenNo ?? null,
        tokenDate: token?.tokenDate ?? null,
      };
    },
  );
}

/**
 * Visit cancellation (REG-03) takes its draft bill with it. A bill with money on it (final or
 * partly paid) blocks the cancellation: that needs a credit note and refund (BIL-04).
 */
export async function cancelBillsOfVisit(
  tx: Tx,
  actor: Actor,
  encounterId: string,
  reason: string,
  now: Date,
): Promise<'ok' | 'has_money'> {
  const rows = await tx
    .select()
    .from(bill)
    .where(and(eq(bill.encounterId, encounterId), ne(bill.status, 'cancelled')))
    .for('update');
  if (rows.some((b) => b.status === 'final' || b.paidPaise > 0n)) return 'has_money';
  for (const b of rows) {
    await tx
      .update(bill)
      .set({ status: 'cancelled', cancelNote: reason, cancelledBy: actor.userId, cancelledAt: now })
      .where(eq(bill.id, b.id));
    await releaseOrdersOfBill(tx, b.id);
  }
  return 'ok';
}

// ---------------------------------------------------------------- read model

export interface BillLineView {
  id: string;
  seq: number;
  description: string;
  descriptionHi: string | null;
  qty: string;
  unitRatePaise: bigint;
  amountPaise: bigint;
  discountPaise: bigint;
  gstRateBp: number;
  cgstPaise: bigint;
  sgstPaise: bigint;
  patientSharePaise: bigint;
  sacHsn: string | null;
  /** The order this line charges (OPD-04), if any. */
  clinicalOrderId: string | null;
}

export interface PaymentView {
  id: string;
  collectionId: string;
  number: string;
  /** `refund` rows are negative (BIL-04). */
  kind: string;
  mode: PaymentMode;
  amountPaise: bigint;
  upiRef: string | null;
  cardLast4: string | null;
  receivedAt: Date;
  receivedByName: string | null;
  status: string;
}

export interface CreditNoteView {
  id: string;
  number: string;
  amountPaise: bigint;
  issuedAt: Date;
  issuedByName: string | null;
  reasonLabel: string;
  reasonLabelHi: string | null;
  reasonText: string | null;
  cancelsBill: boolean;
}

export interface DiscountView {
  id: string;
  /** Null = the whole bill. */
  lineId: string | null;
  mode: string;
  percentBp: number | null;
  amountPaise: bigint;
  reasonLabel: string;
  reasonLabelHi: string | null;
  reasonText: string | null;
  /** Set when a supervisor approved it. */
  approvedByName: string | null;
}

export interface BillView {
  id: string;
  number: string | null;
  status: BillStatus;
  kind: string;
  billDate: string;
  encounterId: string;
  encounterNumber: string;
  encounterStatus: string;
  doctorName: string;
  doctorNameHi: string | null;
  patient: {
    id: string;
    uhid: string;
    fullName: string;
    nameHi: string | null;
    sex: string;
    dob: string;
    mobile: string | null;
  };
  tokenNo: number | null;
  grossPaise: bigint;
  discountPaise: bigint;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  roundOffPaise: bigint;
  netPaise: bigint;
  patientSharePaise: bigint;
  creditedPaise: bigint;
  paidPaise: bigint;
  balancePaise: bigint;
  cancelNote: string | null;
  lines: BillLineView[];
  payments: PaymentView[];
  creditNotes: CreditNoteView[];
  discounts: DiscountView[];
  /** Orders of the visit on no bill yet (drafts only; empty for final bills). */
  unbilledOrders: UnbilledOrder[];
}

export async function getBillView(
  q: Queryable,
  facilityId: string,
  billId: string,
): Promise<BillView | null> {
  const [row] = await q
    .select({
      b: bill,
      encounterNumber: encounter.number,
      encounterStatus: encounter.status,
      doctorName: doctorProfile.displayName,
      doctorNameHi: doctorProfile.displayNameHi,
      p: {
        id: patient.id,
        uhid: patient.uhid,
        fullName: patient.fullName,
        nameHi: patient.nameHi,
        sex: patient.sex,
        dob: patient.dob,
        mobile: patient.mobile,
      },
      tokenNo: opdToken.tokenNo,
    })
    .from(bill)
    .innerJoin(encounter, eq(encounter.id, bill.encounterId))
    .innerJoin(doctorProfile, eq(doctorProfile.id, encounter.doctorId))
    .innerJoin(patient, eq(patient.id, bill.patientId))
    .leftJoin(opdToken, eq(opdToken.encounterId, encounter.id))
    .where(and(eq(bill.id, billId), eq(bill.facilityId, facilityId)));
  if (!row) return null;
  const lines = await q
    .select({
      id: billLine.id,
      seq: billLine.seq,
      description: billLine.description,
      descriptionHi: billLine.descriptionHi,
      qty: billLine.qty,
      unitRatePaise: billLine.unitRatePaise,
      amountPaise: billLine.amountPaise,
      discountPaise: billLine.discountPaise,
      gstRateBp: billLine.gstRateBp,
      cgstPaise: billLine.cgstPaise,
      sgstPaise: billLine.sgstPaise,
      patientSharePaise: billLine.patientSharePaise,
      sacHsn: billLine.sacHsn,
      clinicalOrderId: billLine.clinicalOrderId,
    })
    .from(billLine)
    .where(and(eq(billLine.billId, billId), eq(billLine.status, 'active')))
    .orderBy(asc(billLine.seq));
  const payments = await q
    .select({
      id: payment.id,
      collectionId: payment.collectionId,
      number: payment.number,
      kind: payment.kind,
      mode: payment.mode,
      amountPaise: payment.amountPaise,
      upiRef: payment.upiRef,
      cardLast4: payment.cardLast4,
      receivedAt: payment.receivedAt,
      receivedByName: appUser.fullName,
      status: payment.status,
    })
    .from(payment)
    .leftJoin(appUser, eq(appUser.id, payment.receivedBy))
    .where(eq(payment.billId, billId))
    .orderBy(asc(payment.receivedAt), asc(payment.id));
  const notes = await q
    .select({
      id: creditNote.id,
      number: creditNote.number,
      amountPaise: creditNote.amountPaise,
      issuedAt: creditNote.issuedAt,
      issuedByName: appUser.fullName,
      reasonLabel: reasonCode.label,
      reasonLabelHi: reasonCode.labelHi,
      reasonText: creditNote.reasonText,
      cancelsBill: creditNote.cancelsBill,
    })
    .from(creditNote)
    .innerJoin(reasonCode, eq(reasonCode.id, creditNote.reasonCodeId))
    .leftJoin(appUser, eq(appUser.id, creditNote.issuedBy))
    .where(eq(creditNote.billId, billId))
    .orderBy(asc(creditNote.issuedAt), asc(creditNote.id));
  const approver = alias(appUser, 'approver');
  const discounts = await q
    .select({
      id: billDiscount.id,
      lineId: billDiscount.billLineId,
      mode: billDiscount.mode,
      percentBp: billDiscount.percentBp,
      amountPaise: billDiscount.amountPaise,
      reasonLabel: reasonCode.label,
      reasonLabelHi: reasonCode.labelHi,
      reasonText: billDiscount.reasonText,
      approvedByName: approver.fullName,
    })
    .from(billDiscount)
    .innerJoin(reasonCode, eq(reasonCode.id, billDiscount.reasonCodeId))
    .leftJoin(approval, eq(approval.id, billDiscount.approvalId))
    .leftJoin(approver, eq(approver.id, approval.approverId))
    .where(and(eq(billDiscount.billId, billId), eq(billDiscount.status, 'active')))
    .orderBy(asc(billDiscount.createdAt), asc(billDiscount.id));
  const b = row.b;
  return {
    id: b.id,
    number: b.number,
    status: b.status as BillStatus,
    kind: b.kind,
    billDate: b.billDate,
    encounterId: b.encounterId,
    encounterNumber: row.encounterNumber,
    encounterStatus: row.encounterStatus,
    doctorName: row.doctorName,
    doctorNameHi: row.doctorNameHi,
    patient: row.p,
    tokenNo: row.tokenNo,
    grossPaise: b.grossPaise,
    discountPaise: b.discountPaise,
    taxablePaise: b.taxablePaise,
    cgstPaise: b.cgstPaise,
    sgstPaise: b.sgstPaise,
    roundOffPaise: b.roundOffPaise,
    netPaise: b.netPaise,
    patientSharePaise: b.patientSharePaise,
    creditedPaise: b.creditedPaise,
    paidPaise: b.paidPaise,
    balancePaise: b.balancePaise,
    cancelNote: b.cancelNote,
    lines,
    payments: payments.map((p) => ({ ...p, mode: p.mode as PaymentMode })),
    creditNotes: notes,
    discounts,
    unbilledOrders:
      b.status === 'draft'
        ? await unbilledOrders(q, facilityId, b.encounterId, b.tariffId, b.billDate)
        : [],
  };
}

/** Bills of a visit, newest first (the draft, if any, comes first). */
export async function billsForEncounter(q: Queryable, facilityId: string, encounterId: string) {
  return q
    .select({
      id: bill.id,
      number: bill.number,
      status: bill.status,
      netPaise: bill.netPaise,
      balancePaise: bill.balancePaise,
    })
    .from(bill)
    .where(and(eq(bill.facilityId, facilityId), eq(bill.encounterId, encounterId)))
    .orderBy(sql`${bill.status} = 'draft' desc`, desc(bill.createdAt));
}

/**
 * The billing desk worklist: drafts and bills with money still due, newest first. `q` narrows by
 * UHID, mobile or name (simple contains match; the full patient search lives in reception).
 */
export async function pendingBills(
  q: Queryable,
  facilityId: string,
  filter: { q?: string; limit?: number },
) {
  const term = filter.q?.trim();
  const like = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return q
    .select({
      id: bill.id,
      number: bill.number,
      status: bill.status,
      billDate: bill.billDate,
      netPaise: bill.netPaise,
      paidPaise: bill.paidPaise,
      balancePaise: bill.balancePaise,
      encounterNumber: encounter.number,
      patientName: patient.fullName,
      patientNameHi: patient.nameHi,
      uhid: patient.uhid,
      mobile: patient.mobile,
      doctorName: doctorProfile.displayName,
      tokenNo: opdToken.tokenNo,
    })
    .from(bill)
    .innerJoin(encounter, eq(encounter.id, bill.encounterId))
    .innerJoin(patient, eq(patient.id, bill.patientId))
    .innerJoin(doctorProfile, eq(doctorProfile.id, encounter.doctorId))
    .leftJoin(opdToken, eq(opdToken.encounterId, encounter.id))
    .where(
      and(
        eq(bill.facilityId, facilityId),
        or(
          and(eq(bill.status, 'draft'), sql`${bill.netPaise} > 0`),
          // A draft that only waits for orders from Rx transcription (OPD-04) is work too.
          and(
            eq(bill.status, 'draft'),
            sql`exists (select 1 from ${clinicalOrder} o where o.encounter_id = ${bill.encounterId}
              and o.status = 'ordered' and o.bill_line_id is null and o.service_id is not null)`,
          ),
          and(eq(bill.status, 'final'), sql`${bill.balancePaise} > 0`),
        ),
        like
          ? or(
              ilike(patient.fullName, like),
              ilike(patient.uhid, like),
              ilike(patient.mobile, like),
              ilike(encounter.number, like),
            )
          : undefined,
      ),
    )
    .orderBy(desc(bill.createdAt))
    .limit(filter.limit ?? 50);
}

export interface ReceiptData {
  collectionId: string;
  number: string;
  /** `refund`: the amounts are negative and the print is a refund voucher (BIL-04). */
  kind: 'payment' | 'refund';
  receivedAt: Date;
  receivedByName: string | null;
  totalPaise: bigint;
  tenders: {
    mode: PaymentMode;
    amountPaise: bigint;
    upiRef: string | null;
    cardLast4: string | null;
  }[];
  status: 'valid' | 'reversed';
  bill: {
    number: string | null;
    status: BillStatus;
    grossPaise: bigint;
    discountPaise: bigint;
    netPaise: bigint;
    paidPaise: bigint;
    balancePaise: bigint;
    lines: {
      description: string;
      descriptionHi: string | null;
      qty: string;
      unitRatePaise: bigint;
      amountPaise: bigint;
    }[];
  } | null;
  patient: { uhid: string; fullName: string; nameHi: string | null; dob: string; sex: string };
  encounterNumber: string | null;
  doctorName: string | null;
}

/** One collection (receipt) with its bill, for the receipt print (BIL-02; full layouts BIL-05). */
export async function loadReceipt(
  q: Queryable,
  facilityId: string,
  collectionId: string,
): Promise<ReceiptData | null> {
  const rows = await q
    .select({
      p: payment,
      receivedByName: appUser.fullName,
      uhid: patient.uhid,
      fullName: patient.fullName,
      nameHi: patient.nameHi,
      dob: patient.dob,
      sex: patient.sex,
      encounterNumber: encounter.number,
      doctorName: doctorProfile.displayName,
    })
    .from(payment)
    .innerJoin(patient, eq(patient.id, payment.patientId))
    .leftJoin(appUser, eq(appUser.id, payment.receivedBy))
    .leftJoin(encounter, eq(encounter.id, payment.encounterId))
    .leftJoin(doctorProfile, eq(doctorProfile.id, encounter.doctorId))
    .where(and(eq(payment.collectionId, collectionId), eq(payment.facilityId, facilityId)))
    .orderBy(asc(payment.id));
  const first = rows[0];
  if (!first) return null;
  let billData: ReceiptData['bill'] = null;
  if (first.p.billId) {
    const [b] = await q.select().from(bill).where(eq(bill.id, first.p.billId));
    const lines = await q
      .select({
        description: billLine.description,
        descriptionHi: billLine.descriptionHi,
        qty: billLine.qty,
        unitRatePaise: billLine.unitRatePaise,
        amountPaise: billLine.patientSharePaise,
      })
      .from(billLine)
      .where(and(eq(billLine.billId, first.p.billId), eq(billLine.status, 'active')))
      .orderBy(asc(billLine.seq));
    if (b) {
      billData = {
        number: b.number,
        status: b.status as BillStatus,
        grossPaise: b.grossPaise,
        discountPaise: b.discountPaise,
        netPaise: b.netPaise,
        paidPaise: b.paidPaise,
        balancePaise: b.balancePaise,
        lines,
      };
    }
  }
  return {
    collectionId,
    number: first.p.number,
    kind: first.p.kind === 'refund' ? 'refund' : 'payment',
    receivedAt: first.p.receivedAt,
    receivedByName: first.receivedByName,
    totalPaise: rows.reduce((s, r) => s + r.p.amountPaise, 0n),
    tenders: rows.map((r) => ({
      mode: r.p.mode as PaymentMode,
      amountPaise: r.p.amountPaise,
      upiRef: r.p.upiRef,
      cardLast4: r.p.cardLast4,
    })),
    status: rows.every((r) => r.p.status === 'reversed') ? 'reversed' : 'valid',
    bill: billData,
    patient: {
      uhid: first.uhid,
      fullName: first.fullName,
      nameHi: first.nameHi,
      dob: first.dob,
      sex: first.sex,
    },
    encounterNumber: first.encounterNumber,
    doctorName: first.doctorName,
  };
}

/** Services that can be added to a bill: active, priced in the bill's tariff today. */
export async function billableServices(
  q: Queryable,
  facilityId: string,
  filter: { billId: string; q: string; on: string },
) {
  const [b] = await q
    .select({ tariffId: bill.tariffId })
    .from(bill)
    .where(and(eq(bill.id, filter.billId), eq(bill.facilityId, facilityId)));
  if (!b) return null;
  const term = filter.q.trim().toLowerCase();
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const svcs = await q
    .select({
      id: service.id,
      code: service.code,
      name: service.name,
      nameHi: service.nameHi,
      category: service.category,
      gstRateBp: service.defaultGstRateBp,
      isExempt: service.isExempt,
    })
    .from(service)
    .where(
      and(
        eq(service.facilityId, facilityId),
        eq(service.status, 'active'),
        eq(service.isActive, true),
        term
          ? or(sql`${service.searchText} like ${like}`, sql`${term} <% ${service.searchText}`)
          : undefined,
      ),
    )
    .orderBy(asc(service.name))
    .limit(30);
  const out = [];
  for (const s of svcs) {
    const rate = await getRate(q, {
      facilityId,
      serviceId: s.id,
      tariffId: b.tariffId,
      on: filter.on,
    });
    out.push({ ...s, ratePaise: rate?.ratePaise ?? null });
  }
  return out;
}
