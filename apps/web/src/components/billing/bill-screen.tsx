'use client';

import {
  bpToPercent,
  creditableOf,
  formatDateTime,
  formatINR,
  maskRef,
  type Permission,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { PatientHeader } from '@hmis/ui/components/patient-header';
import { cn } from '@hmis/ui/lib/utils';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { inferRouterOutputs } from '@trpc/server';
import { Ban, CheckCircle2, IndianRupee, Percent, Plus, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, type KeyboardEvent } from 'react';
import { useSession } from '@/components/auth/session-provider';
import { PrintButton } from '@/components/print/print-button';
import { PrintOnMount } from '@/components/print/print-on-mount';
import { ShortcutHint } from '@/components/shortcut-hint';
import { useAgeText } from '@/lib/use-age-text';
import { useDebounced } from '@/lib/use-debounced';
import { useErrorText } from '@/lib/use-error-text';
import { useShortcut } from '@/lib/use-shortcut';
import type { AppRouter } from '@/server/trpc/root';
import { useTRPC } from '@/trpc/client';
import { CancelBillDialog, DiscountDialog, VoidDraftDialog } from './bill-adjustments';
import { PaymentDialog, type PaidResult } from './payment-dialog';

/** Bill status chip: text and colour, never colour alone (docs/05 §4). */
export function BillStatusChip({ status }: { status: string }) {
  const t = useTranslations('billing.status');
  return (
    <span
      className={cn(
        'rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ring-inset',
        status === 'final' && 'bg-emerald-50 text-emerald-800 ring-emerald-600/25',
        status === 'draft' && 'bg-amber-50 text-amber-900 ring-amber-600/25',
        status === 'cancelled' && 'bg-red-50 text-red-800 ring-red-600/25',
      )}
    >
      {t(status as 'draft' | 'final' | 'cancelled')}
    </span>
  );
}

/**
 * One OPD bill (BIL-01, docs/12 §2): lines priced from the visit's tariff, "Add service" search
 * (↑/↓, Enter), remove a draft line, totals with GST and round-off, payments with their receipts,
 * and "Collect payment" (F8). The payment that clears the bill finalises it, prints the receipt
 * and releases the token; a final bill is read-only (corrections are credit notes, BIL-04).
 */
export function BillScreen({ billId }: { billId: string }) {
  const t = useTranslations('billing');
  const tR = useTranslations('reception');
  const locale = useLocale();
  const ageText = useAgeText();
  const errorText = useErrorText();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { me } = useSession();
  const can = (p: Permission) => me.permissions.includes(p);

  const bill = useQuery(trpc.billing.get.queryOptions({ billId }));
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState<PaidResult | null>(null);
  const [discounting, setDiscounting] = useState<{ lineId?: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [cancelled, setCancelled] = useState<{
    creditNoteNumber: string;
    refundPaise: string;
    refundCollectionId: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: trpc.billing.pathKey() });
  const remove = useMutation(
    trpc.billing.removeLine.mutationOptions({
      onSuccess: () => {
        setError(null);
        void refresh();
      },
      onError: (e) => setError(errorText(e)),
    }),
  );
  const clear = useMutation(
    trpc.billing.clearDiscount.mutationOptions({
      onSuccess: () => {
        setError(null);
        void refresh();
      },
      onError: (e) => setError(errorText(e)),
    }),
  );
  const finalize = useMutation(
    trpc.billing.finalize.mutationOptions({
      onSuccess: () => {
        setError(null);
        void refresh();
      },
      onError: (e) => setError(errorText(e)),
    }),
  );

  const b = bill.data;
  const canPay =
    !!b && b.status !== 'cancelled' && b.balancePaise > 0n && can('billing.payment.collect');
  useShortcut('F8', () => setPaying(true), canPay && !paying);

  if (bill.isPending) {
    return <div className="h-40 animate-pulse rounded-lg bg-muted" aria-busy="true" />;
  }
  if (!b) {
    return (
      <p role="alert" className="rounded-xl border border-destructive p-4 text-destructive">
        {bill.error ? errorText(bill.error) : t('notFound')}
      </p>
    );
  }
  const draft = b.status === 'draft';
  const canDiscount = draft && can('billing.discount.apply') && b.lines.length > 0;
  const canCancel = b.status === 'final' && can('billing.bill.cancel') && creditableOf(b) > 0n;
  const canVoid = draft && can('billing.bill.cancel') && b.paidPaise === 0n;
  const name = (l: { description: string; descriptionHi: string | null }) =>
    locale === 'hi' && l.descriptionHi ? l.descriptionHi : l.description;
  const collections = [...new Map(b.payments.map((p) => [p.collectionId, p])).values()];

  return (
    <div className="space-y-5">
      <PatientHeader
        name={b.patient.fullName}
        nameHi={b.patient.nameHi}
        ageSex={`${ageText(b.patient.dob)} / ${tR(`sex.${b.patient.sex as 'F' | 'M' | 'O'}`)}`}
        uhid={b.patient.uhid}
        mobileLast4={b.patient.mobile?.slice(-4)}
        mobileLabel={tR('columns.mobile')}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="flex flex-wrap items-center gap-3 text-[1.75rem] leading-tight font-semibold tracking-tight">
            {b.number ? t('billNo', { number: b.number }) : t('draftTitle')}
            <BillStatusChip status={b.status} />
          </h1>
          <p className="text-muted-foreground">
            {t('visitLine', {
              number: b.encounterNumber,
              doctor: locale === 'hi' && b.doctorNameHi ? b.doctorNameHi : b.doctorName,
            })}
            {b.tokenNo !== null && ` · ${t('tokenNo', { token: b.tokenNo })}`}
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/billing">{t('backToDesk')}</Link>
        </Button>
      </div>

      {b.status === 'cancelled' && b.cancelNote && (
        <p
          role="status"
          className="rounded-xl bg-red-50 px-4 py-3 font-medium text-red-900 ring-1 ring-red-600/25 ring-inset"
          data-testid="cancelled-banner"
        >
          {t('adj.cancelledBanner', { note: b.cancelNote })}
        </p>
      )}

      {cancelled && (
        <section
          className="space-y-2 rounded-2xl bg-emerald-50 p-5 text-emerald-950 ring-1 ring-emerald-600/25 ring-inset"
          role="status"
          data-testid="cancel-done"
        >
          <p className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <CheckCircle2 aria-hidden className="size-7 text-emerald-600" />
            {BigInt(cancelled.refundPaise) > 0n
              ? t('adj.doneRefund', {
                  number: cancelled.creditNoteNumber,
                  amount: formatINR(BigInt(cancelled.refundPaise)),
                })
              : t('adj.done', { number: cancelled.creditNoteNumber })}
          </p>
          {cancelled.refundCollectionId && (
            <PrintOnMount
              key={cancelled.refundCollectionId}
              template="receipt"
              entityId={cancelled.refundCollectionId}
            />
          )}
        </section>
      )}

      {paid && (
        <section
          className="space-y-3 rounded-2xl bg-emerald-50 p-5 text-emerald-950 ring-1 ring-emerald-600/25 ring-inset"
          role="status"
          data-testid="payment-done"
        >
          <p className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <CheckCircle2 aria-hidden className="size-7 text-emerald-600" />
            {t('paidDone', {
              amount: formatINR(BigInt(paid.totalPaise)),
              receipt: paid.receiptNumber,
            })}
          </p>
          {paid.tokenNo !== null && (
            <p className="text-5xl font-bold tabular-nums">
              <span className="text-2xl font-semibold text-muted-foreground">{t('token')} </span>
              {paid.tokenNo}
            </p>
          )}
          <PrintOnMount key={paid.collectionId} template="receipt" entityId={paid.collectionId} />
        </section>
      )}

      {draft && b.unbilledOrders.length > 0 && can('billing.bill.create') && (
        <UnbilledOrders
          key={b.unbilledOrders.map((o) => o.id).join()}
          billId={b.id}
          orders={b.unbilledOrders}
          onDone={() => void refresh()}
        />
      )}

      <section aria-labelledby="bill-lines" className="space-y-3">
        <h2 id="bill-lines" className="eyebrow">
          {t('lines')}
        </h2>
        {b.lines.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border-strong bg-card/60 p-6 text-center text-muted-foreground">
            {t('noLines')}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
            <table className="w-full text-base">
              <thead className="sticky top-0 border-b bg-muted/60 text-left text-sm text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">{t('cols.item')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{t('cols.qty')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{t('cols.rate')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{t('cols.gst')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{t('cols.amount')}</th>
                  {draft && (
                    <th className="px-3 py-2">
                      <span className="sr-only">{t('cols.actions')}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y [&>tr:hover]:bg-muted/40">
                {b.lines.map((l) => (
                  <tr key={l.id} data-testid="bill-line">
                    <td className="px-4 py-3 font-medium">
                      {name(l)}
                      {l.discountPaise > 0n && (
                        <span
                          className="block text-sm text-muted-foreground"
                          data-testid="line-discount"
                        >
                          {t('adj.lineDiscount', { amount: formatINR(l.discountPaise) })}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {l.qty.replace(/\.?0+$/, '')}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatINR(l.unitRatePaise)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {l.gstRateBp === 0 ? t('exempt') : `${bpToPercent(l.gstRateBp)}%`}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      {formatINR(l.patientSharePaise)}
                    </td>
                    {draft && (
                      <td className="px-3 py-1 text-right whitespace-nowrap">
                        {can('billing.discount.apply') && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('adj.lineDiscountButton', { item: name(l) })}
                            onClick={() => setDiscounting({ lineId: l.id })}
                          >
                            <Percent aria-hidden />
                          </Button>
                        )}
                        {can('billing.bill.create') && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('removeLine', { item: name(l) })}
                            disabled={remove.isPending}
                            onClick={() =>
                              remove.mutate({
                                billId,
                                lineId: l.id,
                                idempotencyKey: crypto.randomUUID(),
                              })
                            }
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {draft && can('billing.bill.create') && (
          <AddService billId={billId} onAdded={() => void refresh()} onError={setError} />
        )}
      </section>

      <section
        aria-labelledby="bill-totals"
        className="ml-auto w-full max-w-md space-y-1.5 rounded-2xl border bg-card p-5 tabular-nums shadow-card"
      >
        <h2 id="bill-totals" className="sr-only">
          {t('totals')}
        </h2>
        <Row label={t('gross')} value={formatINR(b.grossPaise)} />
        {b.discountPaise > 0n && (
          <Row label={t('discount')} value={`-${formatINR(b.discountPaise)}`} />
        )}
        {b.cgstPaise + b.sgstPaise > 0n && (
          <>
            <Row label={t('cgst')} value={formatINR(b.cgstPaise)} />
            <Row label={t('sgst')} value={formatINR(b.sgstPaise)} />
          </>
        )}
        {b.roundOffPaise !== 0n && <Row label={t('roundOff')} value={formatINR(b.roundOffPaise)} />}
        <Row label={t('net')} value={formatINR(b.netPaise)} strong testId="bill-net" />
        {b.creditedPaise > 0n && (
          <Row
            label={t('adj.credited')}
            value={`-${formatINR(b.creditedPaise)}`}
            testId="bill-credited"
          />
        )}
        <Row label={t('paid')} value={formatINR(b.paidPaise)} testId="bill-paid" />
        <div
          className={cn(
            '-mx-5 mt-3 -mb-5 flex items-baseline justify-between rounded-b-2xl border-t px-5 py-4',
            b.balancePaise > 0n ? 'bg-amber-50/70' : 'bg-emerald-50/70',
          )}
        >
          <span className="font-semibold">{t('balance')}</span>
          <span className="text-3xl font-bold tracking-tight" data-testid="bill-balance">
            {formatINR(b.balancePaise)}
          </span>
        </div>
      </section>

      {b.discounts.length > 0 && (
        <section aria-labelledby="bill-discounts" className="space-y-2">
          <h2 id="bill-discounts" className="eyebrow">
            {t('adj.discounts')}
          </h2>
          <ul
            className="divide-y rounded-xl border bg-card shadow-card"
            data-testid="discount-list"
          >
            {b.discounts.map((d) => {
              const line = b.lines.find((l) => l.id === d.lineId);
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <p>
                    {t('adj.discountRow', {
                      scope: line ? name(line) : t('adj.discountOnBill'),
                      amount: formatINR(d.amountPaise),
                      reason: locale === 'hi' && d.reasonLabelHi ? d.reasonLabelHi : d.reasonLabel,
                    })}
                    {d.reasonText && ` (${d.reasonText})`}
                    {d.approvedByName && (
                      <span className="text-muted-foreground">
                        {' · '}
                        {t('adj.approvedBy', { name: d.approvedByName })}
                      </span>
                    )}
                  </p>
                  {draft && can('billing.discount.apply') && (
                    <Button
                      variant="outline"
                      disabled={clear.isPending}
                      onClick={() =>
                        clear.mutate({
                          billId,
                          lineId: d.lineId ?? undefined,
                          idempotencyKey: crypto.randomUUID(),
                        })
                      }
                    >
                      {t('removeDiscountLine')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {error && (
        <p role="alert" className="font-medium text-destructive">
          {error}
        </p>
      )}

      <div className="hidden flex-wrap items-center justify-between gap-3 has-[button]:flex">
        <div className="flex flex-wrap gap-1">
          {canDiscount && (
            <Button variant="ghost" onClick={() => setDiscounting({})} data-testid="discount-open">
              <Percent aria-hidden />
              {t('adj.discountButton')}
            </Button>
          )}
          {canVoid && (
            <Button variant="ghost" onClick={() => setVoiding(true)} data-testid="void-open">
              <Ban aria-hidden />
              {t('adj.voidButton')}
            </Button>
          )}
          {canCancel && (
            <Button
              variant="ghost"
              className="text-destructive hover:bg-red-50 hover:text-destructive"
              onClick={() => {
                setCancelled(null);
                setCancelling(true);
              }}
              data-testid="cancel-open"
            >
              <Ban aria-hidden />
              {t('adj.cancelButton')}
            </Button>
          )}
        </div>
        <div className="ml-auto flex flex-wrap gap-3">
          {draft && b.balancePaise === 0n && b.lines.length > 0 && can('billing.bill.finalize') && (
            <Button
              size="lg"
              disabled={finalize.isPending}
              onClick={() => finalize.mutate({ billId, idempotencyKey: crypto.randomUUID() })}
            >
              {t('finalize')}
            </Button>
          )}
          {canPay && (
            <Button variant="money" size="lg" onClick={() => setPaying(true)} data-testid="collect">
              <IndianRupee aria-hidden />
              {t('collect', { amount: formatINR(b.balancePaise) })}
              <ShortcutHint keys="F8" />
            </Button>
          )}
        </div>
      </div>

      {collections.length > 0 && (
        <section aria-labelledby="bill-payments" className="space-y-2">
          <h2 id="bill-payments" className="eyebrow">
            {t('payments')}
          </h2>
          <ul className="divide-y rounded-2xl border bg-card shadow-card">
            {collections.map((c) => {
              const rows = b.payments.filter((p) => p.collectionId === c.collectionId);
              return (
                <li
                  key={c.collectionId}
                  className="flex flex-wrap items-center justify-between gap-3 p-3"
                >
                  <div>
                    <p className="font-semibold">
                      {c.kind === 'refund' && `${t('adj.refundRow')} · `}
                      {c.number} · {formatDateTime(c.receivedAt)}
                    </p>
                    <p className="text-muted-foreground">
                      {rows
                        .map(
                          (p) =>
                            `${t(`modes.${p.mode as 'cash' | 'upi' | 'card'}`)} ${formatINR(p.amountPaise)}${
                              p.upiRef ? ` (UTR ${maskRef(p.upiRef)})` : ''
                            }${p.cardLast4 ? ` (…${p.cardLast4})` : ''}`,
                        )
                        .join(' + ')}
                      {c.receivedByName && ` · ${c.receivedByName}`}
                    </p>
                  </div>
                  {can('billing.payment.collect') && (
                    <div className="flex flex-wrap gap-2">
                      <PrintButton
                        template="receipt"
                        entityId={c.collectionId}
                        label={c.kind === 'refund' ? t('adj.printVoucher') : t('printReceipt')}
                        variant="outline"
                        shortcut={false}
                      />
                      <PrintButton
                        template="receipt-a5"
                        entityId={c.collectionId}
                        label={c.kind === 'refund' ? t('adj.printVoucherA5') : t('printReceiptA5')}
                        variant="outline"
                        shortcut={false}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {b.creditNotes.length > 0 && (
        <section aria-labelledby="bill-credit-notes" className="space-y-2">
          <h2 id="bill-credit-notes" className="eyebrow">
            {t('adj.creditNotes')}
          </h2>
          <ul
            className="divide-y rounded-xl border bg-card shadow-card"
            data-testid="credit-note-list"
          >
            {b.creditNotes.map((c) => (
              <li key={c.id} className="flex flex-wrap justify-between gap-3 p-3">
                <span>
                  {t('adj.creditNoteRow', { number: c.number, date: formatDateTime(c.issuedAt) })}
                  {' · '}
                  {locale === 'hi' && c.reasonLabelHi ? c.reasonLabelHi : c.reasonLabel}
                  {c.issuedByName && ` · ${c.issuedByName}`}
                </span>
                <span className="font-medium tabular-nums">{formatINR(c.amountPaise)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {discounting && canDiscount && (
        <DiscountDialog
          bill={b}
          lineId={discounting.lineId}
          open
          onOpenChange={(o) => !o && setDiscounting(null)}
          onDone={() => {
            setError(null);
            void refresh();
          }}
        />
      )}
      {canCancel && (
        <CancelBillDialog
          bill={b}
          open={cancelling}
          onOpenChange={setCancelling}
          onDone={(r) => {
            setCancelled(r);
            void refresh();
            void queryClient.invalidateQueries({ queryKey: [['queue']] });
          }}
        />
      )}
      {canVoid && (
        <VoidDraftDialog
          billId={billId}
          open={voiding}
          onOpenChange={setVoiding}
          onDone={() => void refresh()}
        />
      )}

      {canPay && (
        <PaymentDialog
          billId={billId}
          balancePaise={b.balancePaise}
          open={paying}
          onOpenChange={setPaying}
          onPaid={(r) => {
            setPaid(r);
            void refresh();
            void queryClient.invalidateQueries({ queryKey: [['queue']] });
          }}
        />
      )}
    </div>
  );
}

function Row({
  label,
  value,
  strong,
  testId,
}: {
  label: string;
  value: string;
  strong?: boolean;
  testId?: string;
}) {
  return (
    <div className={cn('flex justify-between gap-4', strong && 'font-semibold')}>
      <span>{label}</span>
      <span data-testid={testId}>{value}</span>
    </div>
  );
}

/** Service search for a draft: type, ↑/↓, Enter adds; services without a rate cannot be picked. */
function AddService({
  billId,
  onAdded,
  onError,
}: {
  billId: string;
  onAdded: () => void;
  onError: (e: string | null) => void;
}) {
  const t = useTranslations('billing');
  const locale = useLocale();
  const errorText = useErrorText();
  const trpc = useTRPC();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const debounced = useDebounced(q.trim(), 150);
  const listId = useId();
  const list = useQuery(
    trpc.billing.services.queryOptions(
      { billId, q: debounced },
      { enabled: debounced.length > 0, placeholderData: keepPreviousData },
    ),
  );
  const rows = debounced ? (list.data ?? []) : [];
  const add = useMutation(
    trpc.billing.addLine.mutationOptions({
      onSuccess: () => {
        onError(null);
        setQ('');
        onAdded();
      },
      onError: (e) => onError(errorText(e)),
    }),
  );
  const pick = (i: number) => {
    const s = rows[i];
    if (!s || s.ratePaise === null || add.isPending) return;
    add.mutate({ billId, serviceId: s.id, idempotencyKey: crypto.randomUUID() });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(active);
    }
  };
  return (
    <div className="max-w-2xl space-y-2">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          role="combobox"
          autoComplete="off"
          aria-label={t('addService')}
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-activedescendant={rows[active] ? `${listId}-${rows[active].id}` : undefined}
          placeholder={t('addServicePlaceholder')}
          className="pl-10"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {rows.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('addService')}
          className="divide-y rounded-xl border bg-card shadow-card"
        >
          {rows.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${s.id}`}
              role="option"
              aria-selected={i === active}
              aria-disabled={s.ratePaise === null}
              onClick={() => pick(i)}
              onMouseMove={() => i !== active && setActive(i)}
              className={cn(
                'flex min-h-12 cursor-pointer items-center justify-between gap-3 px-3 py-2',
                i === active && 'bg-accent outline-2 -outline-offset-2 outline-ring',
                s.ratePaise === null && 'cursor-not-allowed text-muted-foreground',
              )}
            >
              <span>
                <Plus aria-hidden className="mr-2 inline size-4" />
                {locale === 'hi' && s.nameHi ? s.nameHi : s.name}
                <span className="ml-2 text-sm text-muted-foreground">{s.code}</span>
              </span>
              <span className="tabular-nums">
                {s.ratePaise === null ? t('noRate') : formatINR(s.ratePaise)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {debounced && list.isSuccess && rows.length === 0 && (
        <p className="text-muted-foreground">{t('noServices')}</p>
      )}
    </div>
  );
}

type Unbilled = NonNullable<
  inferRouterOutputs<AppRouter>['billing']['get']
>['unbilledOrders'][number];

/**
 * Orders from Rx transcription not on a bill yet (OPD-04, docs/12 §2): pre-ticked; an order whose
 * service has no rate in the tariff cannot be ticked (docs/12 §1) and says so.
 */
function UnbilledOrders({
  billId,
  orders,
  onDone,
}: {
  billId: string;
  orders: Unbilled[];
  onDone: () => void;
}) {
  const t = useTranslations('billing.orders');
  const tB = useTranslations('billing');
  const locale = useLocale();
  const errorText = useErrorText();
  const trpc = useTRPC();
  const [ticked, setTicked] = useState(
    () => new Set(orders.filter((o) => o.ratePaise !== null).map((o) => o.id)),
  );
  const [message, setMessage] = useState<string | null>(null);
  const add = useMutation(
    trpc.billing.addOrders.mutationOptions({
      onSuccess: (r) => {
        setMessage(r.skipped.length > 0 ? t('skipped', { count: r.skipped.length }) : null);
        onDone();
      },
      onError: (e) => setMessage(errorText(e)),
    }),
  );
  return (
    <section
      aria-labelledby="bill-orders"
      className="space-y-3 rounded-xl border border-primary/50 bg-card p-4 shadow-card"
      data-testid="unbilled-orders"
    >
      <h2 id="bill-orders" className="text-xl font-semibold">
        {t('title')}
      </h2>
      <ul className="space-y-2">
        {orders.map((o) => (
          <li key={o.id}>
            <label
              className={cn(
                'flex min-h-12 items-center gap-3 rounded-md border px-3',
                o.ratePaise === null && 'opacity-60',
              )}
            >
              <input
                type="checkbox"
                className="size-6 accent-primary"
                checked={ticked.has(o.id)}
                disabled={o.ratePaise === null}
                onChange={() =>
                  setTicked((s) => {
                    const n = new Set(s);
                    if (n.has(o.id)) n.delete(o.id);
                    else n.add(o.id);
                    return n;
                  })
                }
              />
              <span className="flex-1 text-lg">
                {locale === 'hi' && o.nameHi ? o.nameHi : o.name}
              </span>
              <span className="tabular-nums">
                {o.ratePaise === null ? tB('noRate') : formatINR(o.ratePaise)}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {message && <p role="status">{message}</p>}
      <div className="flex justify-end">
        <Button
          type="button"
          disabled={ticked.size === 0 || add.isPending}
          onClick={() =>
            add.mutate({ billId, orderIds: [...ticked], idempotencyKey: crypto.randomUUID() })
          }
        >
          <Plus aria-hidden />
          {t('add', { count: ticked.size })}
        </Button>
      </div>
    </section>
  );
}
