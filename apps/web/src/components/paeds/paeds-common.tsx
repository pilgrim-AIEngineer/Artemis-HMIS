'use client';

import type { inferRouterOutputs } from '@trpc/server';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AppRouter } from '@/server/trpc/root';

export type ImmunisationCard = inferRouterOutputs<AppRouter>['paeds']['card'];
export type GrowthOverview = inferRouterOutputs<AppRouter>['paeds']['growth'];
export type CardRow = ImmunisationCard['rows'][number];
export type PaedsT = ReturnType<typeof useTranslations<'paeds'>>;

/** Looks up a catalogue key built at run time (closed sets, all in the catalogue). */
export const key = (t: PaedsT) =>
  t as unknown as (k: string, v?: Record<string, string | number>) => string;

/**
 * The immunisation schedule, intervals, growth and dose rules are the draft of docs/33 / docs/11
 * until the paediatrician has reviewed them (build plan, `32 §5`).
 */
export function SignOffBanner({ signedOff }: { signedOff: boolean }) {
  const t = useTranslations('paeds');
  if (signedOff) return null;
  return (
    <p
      role="note"
      data-testid="paeds-pending-signoff"
      className="flex gap-2.5 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 ring-1 ring-amber-600/25 ring-inset"
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700" />
      <span>
        <strong className="font-semibold">{t('pendingSignOff.title')}</strong>{' '}
        {t('pendingSignOff.body')}
      </span>
    </p>
  );
}
