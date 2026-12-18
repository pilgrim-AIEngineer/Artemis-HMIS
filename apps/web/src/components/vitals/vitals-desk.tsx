'use client';

import { type QueuePriority } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { useQuery } from '@tanstack/react-query';
import type { inferRouterOutputs } from '@trpc/server';
import { HeartPulse, Pencil, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useAgeText } from '@/lib/use-age-text';
import { useLiveQueue } from '@/lib/use-live-queue';
import type { AppRouter } from '@/server/trpc/root';
import { useTRPC } from '@/trpc/client';

type Desk = inferRouterOutputs<AppRouter>['vitals']['desk'];
type Item = Desk['waiting'][number];

/**
 * Vitals desk list (OPD-01, docs/11 §1): patients waiting for vitals, priority first then oldest,
 * with the ones measured today below for corrections. One tap opens the form. Live over SSE like
 * the queue (polling when there is no stream).
 */
export function VitalsDesk() {
  const t = useTranslations('vitals');
  const tQ = useTranslations('queue');
  const ageText = useAgeText();
  const locale = useLocale();
  const trpc = useTRPC();
  const { refetchInterval } = useLiveQueue();
  const desk = useQuery(trpc.vitals.desk.queryOptions(undefined, { refetchInterval }));

  const doctorName = (d: Item['doctor']) =>
    locale === 'hi' && d.displayNameHi ? d.displayNameHi : d.displayName;
  const urgent = (p: QueuePriority) => p !== 'normal';

  const row = (i: Item, done: boolean) => (
    <li
      key={i.tokenId}
      data-state={i.queueState}
      data-token={i.tokenNo}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors duration-150 hover:bg-muted/50"
    >
      <p
        className={cn(
          'grid size-11 shrink-0 place-items-center rounded-xl text-lg font-bold tabular-nums ring-1 ring-inset',
          done
            ? 'bg-muted text-muted-foreground ring-border'
            : 'bg-accent text-primary ring-primary/20',
        )}
        aria-label={tQ('tokenNo', { no: i.tokenNo })}
      >
        {i.tokenNo}
      </p>
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg leading-snug font-semibold tracking-tight">
          {locale === 'hi' && i.nameHi ? i.nameHi : i.fullName}
        </p>
        <p className="truncate text-sm text-muted-foreground tabular-nums">
          {ageText(i.dob)} / {tQ(`sex.${i.sex as 'F' | 'M' | 'O'}`)} · {i.uhid} ·{' '}
          {doctorName(i.doctor)}
        </p>
      </div>
      {urgent(i.priority) && (
        <span className="rounded-full bg-destructive px-2.5 py-0.5 text-sm font-semibold text-destructive-foreground">
          {tQ(`priorities.${i.priority}`)}
        </span>
      )}
      {i.flags.some((f) => f.level !== 'alert') && (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-sm font-semibold text-amber-900 ring-1 ring-amber-600/25 ring-inset">
          <TriangleAlert aria-hidden className="size-3.5 text-amber-600" />
          {t('outOfRange')}
        </span>
      )}
      <Button asChild variant={done ? 'outline' : 'default'}>
        <Link href={`/nursing/vitals/${i.tokenId}`}>
          {done ? <Pencil aria-hidden /> : <HeartPulse aria-hidden />}
          {done ? t('edit') : t('enter')}
        </Link>
      </Button>
    </li>
  );

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
          {t('deskTitle')}
        </h1>
        <p className="text-muted-foreground">{t('deskHint')}</p>
      </div>

      {desk.isError && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 p-4 text-red-900 ring-1 ring-red-600/25 ring-inset"
        >
          {t('loadFailed')}
        </p>
      )}

      <section aria-labelledby="vitals-waiting" className="space-y-3">
        <h2
          id="vitals-waiting"
          className="flex items-center gap-2 text-lg font-semibold tracking-tight"
        >
          {t('waitingTitle')}
          {desk.data && (
            <span className="rounded-full bg-primary px-2 text-sm leading-6 font-semibold text-primary-foreground tabular-nums">
              <span className="sr-only">(</span>
              {desk.data.waiting.length}
              <span className="sr-only">)</span>
            </span>
          )}
        </h2>
        {desk.data && desk.data.waiting.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border-strong bg-card/60 p-6 text-center text-muted-foreground">
            {t('nobodyWaiting')}
          </p>
        ) : (
          <ul
            className="divide-y overflow-hidden rounded-2xl border bg-card shadow-card"
            data-testid="vitals-waiting"
          >
            {desk.data?.waiting.map((i) => row(i, false))}
          </ul>
        )}
      </section>

      {desk.data && desk.data.done.length > 0 && (
        <section aria-labelledby="vitals-done" className={cn('space-y-3')}>
          <h2 id="vitals-done" className="text-lg font-semibold tracking-tight">
            {t('doneTitle')}
          </h2>
          <ul
            className="divide-y overflow-hidden rounded-2xl border bg-card shadow-card"
            data-testid="vitals-done"
          >
            {desk.data.done.map((i) => row(i, true))}
          </ul>
        </section>
      )}
    </div>
  );
}
