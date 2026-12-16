'use client';

import {
  formatDate,
  formatINR,
  QUEUE_PRIORITIES,
  VISIT_TYPES,
  type QueuePriority,
  type VisitType,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { Label } from '@hmis/ui/components/label';
import { PatientHeader } from '@hmis/ui/components/patient-header';
import { Select } from '@hmis/ui/components/select';
import { cn } from '@hmis/ui/lib/utils';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, IndianRupee, ListChecks, ReceiptText, Ticket } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '@/components/auth/session-provider';
import { PaymentDialog, type PaidResult } from '@/components/billing/payment-dialog';
import { ShortcutHint } from '@/components/shortcut-hint';
import { PrintButton } from '@/components/print/print-button';
import { PrintOnMount } from '@/components/print/print-on-mount';
import { useAgeText } from '@/lib/use-age-text';
import { useErrorText } from '@/lib/use-error-text';
import { useShortcut } from '@/lib/use-shortcut';
import { useTRPC } from '@/trpc/client';

const DOCTOR_KEY = 'hmis.visit.doctor';

/**
 * New OPD visit (REG-03, docs/10 §4): choose the doctor (large buttons, last one pre-selected),
 * see the suggested visit type and the fee from the tariff, then save. The same `idempotencyKey`
 * is used for every submit of this form, so a double click or a retry after a network blip cannot
 * make two visits. The fee is shown, not typed: concessions go through a discount with approval.
 */
export function VisitForm({ patientId }: { patientId: string }) {
  const t = useTranslations('visit');
  const tQ = useTranslations('queue');
  const tR = useTranslations('reception');
  const errorText = useErrorText();
  const ageText = useAgeText();
  const locale = useLocale();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { me } = useSession();
  const canRelease = me.permissions.includes('billing.payment.collect');
  const canBill = me.permissions.includes('billing.bill.create');

  const patient = useQuery(trpc.patients.get.queryOptions({ id: patientId }));
  const doctors = useQuery(trpc.visit.doctors.queryOptions());

  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [visitType, setVisitType] = useState<VisitType | null>(null);
  const [priority, setPriority] = useState<QueuePriority>('normal');
  const [complaint, setComplaint] = useState('');
  const [allowRepeat, setAllowRepeat] = useState(false);
  const [error, setError] = useState<{ text: string; key: string } | null>(null);
  const idempotencyKey = useRef(crypto.randomUUID());

  // Default doctor: the last one used at this workstation, else the only one.
  const list = doctors.data ?? [];
  const chosen =
    doctorId ??
    (list.length === 1
      ? list[0]!.id
      : (list.find(
          (d) =>
            d.id ===
            (typeof window === 'undefined' ? null : window.localStorage.getItem(DOCTOR_KEY)),
        )?.id ?? null));
  useEffect(() => {
    if (chosen) window.localStorage.setItem(DOCTOR_KEY, chosen);
  }, [chosen]);

  const preview = useQuery(
    trpc.visit.preview.queryOptions(
      chosen ? { patientId, doctorId: chosen, visitType: visitType ?? undefined } : skipToken,
    ),
  );
  const p = preview.data;
  const effectiveType = visitType ?? p?.suggestedVisitType ?? 'new';

  const create = useMutation(
    trpc.visit.create.mutationOptions({
      onError: (e) =>
        setError({ text: errorText(e), key: (e as { message?: string }).message ?? '' }),
      onSuccess: () => {
        setError(null);
        void queryClient.invalidateQueries({ queryKey: [['queue']] });
      },
    }),
  );
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState<PaidResult | null>(null);
  const created0 = create.data;
  // The draft bill of the new visit (BIL-01): its balance is what the payment dialog collects.
  const bill = useQuery(
    trpc.billing.get.queryOptions(created0 && canBill ? { billId: created0.billId } : skipToken),
  );
  const canPay =
    !!created0 &&
    canRelease &&
    created0.tokenNo === null &&
    !paid &&
    (bill.data?.balancePaise ?? 0n) > 0n;
  useShortcut('F8', () => setPaying(true), canPay && !paying);

  const issue = useMutation(
    trpc.visit.issueToken.mutationOptions({
      onError: (e) => setError({ text: errorText(e), key: '' }),
      onSuccess: () => void queryClient.invalidateQueries({ queryKey: [['queue']] }),
    }),
  );

  if (patient.isPending || doctors.isPending) {
    return <div className="h-40 animate-pulse rounded-lg bg-muted" aria-busy="true" />;
  }
  const pt = patient.data;
  if (!pt) {
    return (
      <p role="alert" className="rounded-xl border border-destructive p-4 text-destructive">
        {t('patientNotFound')}
      </p>
    );
  }

  const created = create.data;
  const fee = created ? BigInt(created.feePaise) : (p?.fee.ratePaise ?? 0n);
  const feeMissing =
    (created?.feeBasis ?? p?.fee.basis) === 'no_rule' ||
    (created?.feeBasis ?? p?.fee.basis) === 'no_rate';
  const followUpLine = (() => {
    if (!p) return null;
    const f = p.followUp;
    if (f.eligible)
      return t('followUp.valid', { date: formatDate(f.validUntil!), left: f.remainingFollowUps });
    if (f.reason === 'exhausted') return t('followUp.exhausted');
    if (f.reason === 'expired') return t('followUp.expired', { date: formatDate(f.indexDate!) });
    if (f.reason === 'disabled') return t('followUp.disabled');
    return null;
  })();

  const submit = () => {
    if (!chosen || create.isPending) return;
    create.mutate({
      patientId,
      doctorId: chosen,
      visitType: effectiveType,
      priority,
      chiefComplaint: complaint || undefined,
      allowRepeatToday: allowRepeat,
      idempotencyKey: idempotencyKey.current,
    });
  };

  const header = (
    <PatientHeader
      name={pt.fullName}
      nameHi={pt.nameHi}
      ageSex={`${ageText(pt.dob)} / ${tR(`sex.${pt.sex as 'F' | 'M' | 'O'}`)}`}
      uhid={pt.uhid}
      mobileLast4={pt.mobile?.slice(-4)}
      mobileLabel={tR('columns.mobile')}
    />
  );

  if (created) {
    return (
      <div className="space-y-5">
        {header}
        <section
          aria-labelledby="visit-done"
          className="space-y-5 rounded-2xl border bg-card p-6 shadow-card"
          data-testid="visit-created"
        >
          <h1
            id="visit-done"
            className="flex items-center gap-3 text-xl font-semibold tracking-tight"
          >
            <CircleCheck aria-hidden className="size-7 shrink-0 text-emerald-600" />
            {t('created', { number: created.number })}
          </h1>
          {created.tokenNo !== null ? (
            <p
              className="inline-flex items-baseline gap-3 rounded-2xl border-2 border-dashed border-primary/40 bg-accent/50 px-6 py-3 text-6xl font-bold text-primary tabular-nums"
              role="status"
            >
              <span className="text-xl font-semibold text-muted-foreground">
                {t('tokenLabel')}{' '}
              </span>
              {created.tokenNo}
            </p>
          ) : paid ? null : (
            <p className="text-lg" role="status">
              {feeMissing ? t('feeMissing') : t('collectThenToken', { amount: formatINR(fee) })}
            </p>
          )}
          {paid && (
            <div className="space-y-2" data-testid="visit-paid">
              <p
                className="flex items-center gap-2 text-lg font-semibold text-emerald-800"
                role="status"
              >
                {t('paid', {
                  amount: formatINR(BigInt(paid.totalPaise)),
                  receipt: paid.receiptNumber,
                })}
              </p>
              {paid.tokenNo !== null ? (
                <p
                  className="inline-flex items-baseline gap-3 rounded-2xl border-2 border-dashed border-primary/40 bg-accent/50 px-6 py-3 text-6xl font-bold text-primary tabular-nums"
                  role="status"
                >
                  <span className="text-xl font-semibold text-muted-foreground">
                    {t('tokenLabel')}{' '}
                  </span>
                  {paid.tokenNo}
                </p>
              ) : (
                <p className="text-xl" role="status">
                  {t('stillDue', { amount: formatINR(BigInt(paid.balancePaise)) })}
                </p>
              )}
              <PrintOnMount
                key={paid.collectionId}
                template="receipt"
                entityId={paid.collectionId}
              />
            </div>
          )}
          {issue.data && (
            <p
              className="inline-flex items-baseline gap-3 rounded-2xl border-2 border-dashed border-primary/40 bg-accent/50 px-6 py-3 text-6xl font-bold text-primary tabular-nums"
              role="status"
            >
              <span className="text-xl font-semibold text-muted-foreground">
                {t('tokenLabel')}{' '}
              </span>
              {issue.data.tokenNo}
            </p>
          )}
          {error && (
            <p role="alert" className="font-medium text-destructive">
              {error.text}
            </p>
          )}
          {(created.printSheet || issue.data?.printSheet) && !paid && (
            <PrintOnMount template="opd-sheet" entityId={created.encounterId} />
          )}
          <div className="flex flex-wrap items-start gap-3 border-t pt-5">
            <PrintButton
              template="opd-sheet"
              entityId={created.encounterId}
              label={t('printSheet')}
              variant="outline"
              size="lg"
              shortcut={false}
            />
            {canPay && (
              <Button
                variant="money"
                size="lg"
                autoFocus
                onClick={() => setPaying(true)}
                data-testid="visit-collect"
              >
                <IndianRupee aria-hidden />
                {t('collect', { amount: formatINR(bill.data!.balancePaise) })}
                <ShortcutHint keys="F8" />
              </Button>
            )}
            {paid && (
              <PrintButton
                template="receipt"
                entityId={paid.collectionId}
                label={t('printReceipt')}
                variant="outline"
                size="lg"
                shortcut={false}
              />
            )}
            {/* Fee not priced in the system (no rule / no rate): the token is released by hand. */}
            {created.tokenNo === null && !issue.data && !paid && canRelease && feeMissing && (
              <Button
                variant="money"
                size="lg"
                disabled={issue.isPending}
                onClick={() => issue.mutate({ encounterId: created.encounterId })}
              >
                <Ticket aria-hidden />
                {t('giveToken')}
              </Button>
            )}
            {canBill && (
              <Button asChild variant="outline" size="lg">
                <Link href={`/billing/bills/${created.billId}`}>
                  <ReceiptText aria-hidden />
                  {t('openBill')}
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" size="lg">
              <Link href="/reception/queue">
                <ListChecks aria-hidden />
                {t('openQueue')}
              </Link>
            </Button>
            <Button asChild size="lg" variant={canPay ? 'ghost' : 'default'} autoFocus={!canPay}>
              <Link href="/reception">{tR('summary.backToSearch')}</Link>
            </Button>
          </div>
          {canPay && (
            <PaymentDialog
              billId={created.billId}
              balancePaise={bill.data!.balancePaise}
              open={paying}
              onOpenChange={setPaying}
              onPaid={(r) => {
                setPaid(r);
                void queryClient.invalidateQueries({ queryKey: [['queue']] });
                void queryClient.invalidateQueries({ queryKey: trpc.billing.pathKey() });
              }}
            />
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      <form
        className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="min-w-0 space-y-6">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('title')}
          </h1>

          <fieldset className="space-y-3">
            <legend className="mb-3 eyebrow">{t('doctor')}</legend>
            {list.length === 0 && <p className="text-muted-foreground">{t('noDoctors')}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {list.map((d) => {
                const name = locale === 'hi' && d.displayNameHi ? d.displayNameHi : d.displayName;
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={chosen === d.id}
                    onClick={() => {
                      setDoctorId(d.id);
                      setVisitType(null);
                      setError(null);
                    }}
                    className={cn(
                      'flex min-h-20 pressable items-center gap-3 rounded-xl border bg-card p-4 text-left shadow-card outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                      chosen === d.id
                        ? 'border-primary bg-accent/60 ring-1 ring-primary'
                        : 'hover:border-primary/35 hover:shadow-raised',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'grid size-11 shrink-0 place-items-center rounded-full text-sm font-semibold',
                        chosen === d.id
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-primary/10 text-primary',
                      )}
                    >
                      {d.displayName
                        .replace(/^Dr\.?\s*/i, '')
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((w) => w[0])
                        .join('')}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold tracking-tight">{name}</span>
                      {d.qualifications && (
                        <span className="block truncate text-sm text-muted-foreground">
                          {d.qualifications}
                        </span>
                      )}
                    </span>
                    {chosen === d.id && (
                      <CircleCheck aria-hidden className="size-6 shrink-0 text-primary" />
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {chosen && (
            <>
              <fieldset className="space-y-3">
                <legend className="mb-3 eyebrow">{t('visitType')}</legend>
                <div className="flex flex-wrap gap-2">
                  {VISIT_TYPES.map((v) => (
                    <label
                      key={v}
                      className={cn(
                        'flex min-h-11 pressable cursor-pointer items-center gap-2 rounded-lg border bg-card px-4 py-2 font-medium shadow-xs has-focus-visible:ring-4 has-focus-visible:ring-ring/25',
                        effectiveType === v
                          ? 'border-primary bg-accent text-accent-foreground ring-1 ring-primary'
                          : 'border-border-strong hover:bg-muted',
                      )}
                    >
                      <input
                        type="radio"
                        name="visitType"
                        value={v}
                        className="size-4 accent-[var(--primary)]"
                        checked={effectiveType === v}
                        onChange={() => setVisitType(v)}
                      />
                      {tQ(`visitTypes.${v}`)}
                      {p?.suggestedVisitType === v && (
                        <span className="rounded-full bg-emerald-50 px-2 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-600/25 ring-inset">
                          {t('suggested')}
                        </span>
                      )}
                    </label>
                  ))}
                </div>
                {followUpLine && <p className="text-muted-foreground">{followUpLine}</p>}
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="visit-priority">{t('priority')}</Label>
                  <Select
                    id="visit-priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as QueuePriority)}
                  >
                    {QUEUE_PRIORITIES.map((q) => (
                      <option key={q} value={q}>
                        {tQ(`priorities.${q}`)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="visit-complaint">{t('complaint')}</Label>
                  <Input
                    id="visit-complaint"
                    value={complaint}
                    maxLength={200}
                    onChange={(e) => setComplaint(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}

          {error && (
            <div
              role="alert"
              className="space-y-3 rounded-xl bg-red-50 p-4 ring-1 ring-red-600/25 ring-inset"
            >
              <p className="font-medium text-destructive">{error.text}</p>
              {error.key === 'errors.visit.alreadyToday' && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setAllowRepeat(true);
                    idempotencyKey.current = crypto.randomUUID();
                    setError(null);
                  }}
                >
                  {t('allowRepeat')}
                </Button>
              )}
            </div>
          )}
          {allowRepeat && <p className="font-medium">{t('repeatConfirmed')}</p>}
        </div>

        <aside className="space-y-3 lg:sticky lg:top-20">
          <section aria-live="polite" className="rounded-2xl border bg-card p-5 shadow-card">
            <p className="eyebrow">{t('fee')}</p>
            {!chosen ? (
              <p className="mt-2 text-muted-foreground">{t('pickDoctorForFee')}</p>
            ) : preview.isPending || !p ? (
              <div className="mt-2 h-10 w-40 animate-pulse rounded-lg bg-muted" aria-busy="true" />
            ) : feeMissing ? (
              <p className="mt-1 text-lg font-semibold text-destructive">{t('feeNotSet')}</p>
            ) : (
              <p
                className="mt-1 text-4xl font-bold tracking-tight tabular-nums"
                data-testid="visit-fee"
              >
                {fee === 0n ? t('feeFree') : formatINR(fee)}
              </p>
            )}
            {p?.fee.serviceName && (
              <p className="mt-1 text-sm text-muted-foreground">{p.fee.serviceName}</p>
            )}
            <div className="mt-5 grid gap-2">
              <Button type="submit" size="lg" disabled={!chosen || !p || create.isPending}>
                {create.isPending ? t('saving') : t('save')}
              </Button>
              <Button asChild variant="ghost">
                <Link href={`/reception/patients/${patientId}`}>{t('cancel')}</Link>
              </Button>
            </div>
          </section>
        </aside>
      </form>
    </div>
  );
}
