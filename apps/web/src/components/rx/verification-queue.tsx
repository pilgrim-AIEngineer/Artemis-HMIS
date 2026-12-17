'use client';

import { buildInstruction } from '@hmis/shared';
import { formatDateTime } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleCheck, Expand, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { WarningText } from './warning-text';
import { useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useAgeText } from '@/lib/use-age-text';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';

/**
 * Doctor verification queue (docs/11 §2.7, `rx.verifyMode`, Q15): the paper photo side by side
 * with the typed Rx, oldest first; one tap verifies. The handwritten sheet stays the original;
 * this checks the transcription of it.
 */
export function VerificationQueue() {
  const t = useTranslations('rx');
  const tQ = useTranslations('queue');
  const locale = useLocale();
  const ageText = useAgeText();
  const errorText = useErrorText();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const queue = useQuery(trpc.rx.verificationQueue.queryOptions());
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState(0);
  const items = queue.data ?? [];
  const index = Math.max(
    0,
    items.findIndex((q) => q.prescriptionId === selected),
  );
  const current = items[index];
  const verify = useMutation(
    trpc.rx.verify.mutationOptions({
      onSuccess: () => {
        setError(null);
        setChecked((n) => n + 1);
        // Move on to the one after it; the list refreshes without the verified Rx.
        setSelected(items[index + 1]?.prescriptionId ?? items[index - 1]?.prescriptionId ?? null);
        void queryClient.invalidateQueries({ queryKey: trpc.rx.verificationQueue.queryKey() });
      },
      onError: (e) => setError(errorText(e)),
    }),
  );
  const name = (q: (typeof items)[number]) => (locale === 'hi' && q.nameHi ? q.nameHi : q.fullName);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('verify.title')}
          </h1>
          <p className="text-muted-foreground">{t('verify.hint')}</p>
        </div>
        {items.length > 0 && (
          <p className="rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-foreground tabular-nums">
            {t('verify.toCheck', { count: items.length })}
          </p>
        )}
      </div>
      <FormStatus error={error} className="empty:hidden" />
      {queue.isError && (
        <p
          role="alert"
          className="rounded-2xl bg-red-50 p-4 text-lg text-red-950 ring-1 ring-red-600/25 ring-inset"
        >
          {t('loadFailed')}
        </p>
      )}
      {queue.isPending && <div className="h-96 animate-pulse rounded-2xl bg-muted" aria-busy />}
      {queue.data && items.length === 0 && (
        <p
          role="status"
          className={cn(
            'flex items-center gap-3 rounded-2xl p-6 text-lg',
            checked > 0
              ? 'bg-emerald-50 font-medium text-emerald-950 ring-1 ring-emerald-600/25 ring-inset'
              : 'border border-dashed bg-card text-muted-foreground',
          )}
          data-testid="rx-verify-empty"
        >
          {checked > 0 && <CircleCheck aria-hidden className="size-6 text-money" />}
          {checked > 0 ? t('verify.allDone', { count: checked }) : t('verify.none')}
        </p>
      )}

      {current && (
        <div className="grid items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <nav
            aria-label={t('verify.listLabel')}
            className="overflow-hidden rounded-2xl border bg-card shadow-card lg:sticky lg:top-20"
          >
            <ul className="max-h-[70vh] divide-y overflow-y-auto" data-testid="rx-verify-list">
              {items.map((q, i) => {
                const on = i === index;
                return (
                  <li key={q.prescriptionId}>
                    <button
                      type="button"
                      aria-current={on || undefined}
                      onClick={() => setSelected(q.prescriptionId)}
                      className={cn(
                        'relative flex w-full flex-col items-start gap-0.5 px-4 py-3 text-left outline-none hover:bg-muted/50 focus-visible:bg-accent/70',
                        on &&
                          'bg-accent/70 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary hover:bg-accent/70',
                      )}
                    >
                      <span className="w-full truncate font-semibold">{name(q)}</span>
                      <span className="text-sm text-muted-foreground">
                        {formatDateTime(q.enteredAt)} ·{' '}
                        {t('verify.medicines', { count: q.items.length })}
                      </span>
                      {q.warnings.length > 0 && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-600/30 ring-inset">
                          <TriangleAlert aria-hidden className="size-3.5" />
                          {t('verify.warnings', { count: q.warnings.length })}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          <article
            key={current.prescriptionId}
            className="overflow-hidden rounded-2xl border bg-card shadow-card"
            data-testid="rx-verify-item"
          >
            <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-5 py-3.5">
              <div>
                <h2 className="text-xl font-semibold tracking-tight">{name(current)}</h2>
                <p className="text-sm text-muted-foreground">
                  {ageText(current.dob)} / {tQ(`sex.${current.sex as 'F' | 'M' | 'O'}`)} ·{' '}
                  {current.uhid} · {t('verify.typedBy', { name: current.enteredByName })}
                </p>
              </div>
              <p className="text-sm text-muted-foreground tabular-nums">
                {t('verify.position', { n: index + 1, total: items.length })}
              </p>
            </header>
            <div className="grid gap-5 p-5 xl:grid-cols-2">
              <div>
                {current.scanDocumentId ? (
                  <a
                    href={`/api/documents/rx-scan/${current.scanDocumentId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="group relative block overflow-hidden rounded-xl bg-muted ring-1 ring-border outline-none focus-visible:ring-4 focus-visible:ring-ring/25"
                    title={t('verify.openPhoto')}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- session-checked API image */}
                    <img
                      src={`/api/documents/rx-scan/${current.scanDocumentId}`}
                      alt={t('scan.alt')}
                      className="max-h-[62vh] w-full object-contain"
                    />
                    <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-card/90 px-2 py-1 text-xs font-medium shadow-xs ring-1 ring-border">
                      <Expand aria-hidden className="size-3.5" />
                      {t('verify.openPhoto')}
                    </span>
                  </a>
                ) : (
                  <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
                    {t('verify.noPhoto')}
                  </p>
                )}
              </div>
              <div className="space-y-3 xl:sticky xl:top-20 xl:self-start">
                <ol className="divide-y overflow-hidden rounded-xl ring-1 ring-border">
                  {current.items.map((i, n) => (
                    <li key={n} className="flex gap-3 px-4 py-2.5">
                      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">
                        {n + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold">{i.drugName}</p>
                        <p lang="hi">{i.instructionsHi ?? buildInstruction(i, 'hi')}</p>
                        {i.quantity !== null && (
                          <p className="text-sm text-muted-foreground">
                            {t('med.qtyShort', { n: i.quantity })}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
                {current.warnings.length > 0 && (
                  <ul className="space-y-1.5">
                    {current.warnings.map((w) => (
                      <li
                        key={`${w.code}-${w.row}`}
                        className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-600/30 ring-inset"
                      >
                        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                        <span>
                          {w.row + 1}. <WarningText warning={w} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {/* Beside the lines, so it is in view without scrolling past the photo. */}
                <Button
                  type="button"
                  size="lg"
                  className="w-full"
                  disabled={verify.isPending}
                  onClick={() => verify.mutate({ prescriptionId: current.prescriptionId })}
                >
                  <CheckCircle2 aria-hidden />
                  {items.length > 1 ? t('verify.verifyNext') : t('verify.verify')}
                </Button>
                <p className="text-sm text-muted-foreground">{t('verify.correctHint')}</p>
              </div>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
