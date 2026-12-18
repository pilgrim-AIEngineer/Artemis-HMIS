'use client';

import type { RiskCode } from '@hmis/shared';
import { cn } from '@hmis/ui/lib/utils';
import type { inferRouterOutputs } from '@trpc/server';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { AppRouter } from '@/server/trpc/root';

export type PatientAnc = inferRouterOutputs<AppRouter>['anc']['forPatient'];
export type PregnancyView = NonNullable<PatientAnc['active']>;
export type AncT = ReturnType<typeof useTranslations<'anc'>>;

/** Wording of a risk flag; the codes are a closed set and all are in the catalogue. */
export const riskLabel = (t: AncT, code: RiskCode) =>
  (t as unknown as (key: string) => string)(`risk.${code}`);

/** Risk flags as bold chips: the serious band (`alert`) in red, the rest amber, always with words. */
export function RiskChips({
  risks,
  className,
}: {
  risks: PregnancyView['risks'];
  className?: string;
}) {
  const t = useTranslations('anc');
  if (risks.length === 0) return null;
  return (
    <ul className={cn('flex flex-wrap gap-2', className)} data-testid="anc-risks">
      {risks.map((r, i) => (
        <li
          key={`${r.code}-${i}`}
          data-code={r.code}
          data-level={r.level}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ring-inset',
            r.level === 'alert'
              ? 'bg-red-50 text-red-900 ring-red-600/30'
              : 'bg-amber-50 text-amber-900 ring-amber-600/30',
          )}
        >
          <span aria-hidden className="text-[0.7em]">
            {r.level === 'alert' ? '▲▲' : '▲'}
          </span>
          {riskLabel(t, r.code)}
          {r.value ? ` (${r.value})` : ''}
          {r.text ? `: ${r.text}` : ''}
        </li>
      ))}
    </ul>
  );
}

/**
 * The clinical rules (schedule, re-dating table, risk thresholds) are the draft of docs/33 / docs/11
 * until the owner gynaecologist has reviewed them (build plan, `32 §5`).
 */
export function SignOffBanner({ signedOff }: { signedOff: boolean }) {
  const t = useTranslations('anc');
  if (signedOff) return null;
  return (
    <p
      role="note"
      data-testid="anc-pending-signoff"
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

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export const numOrNull = (s: string): number | null => {
  const v = s.trim();
  if (v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function Section({
  id,
  title,
  children,
  aside,
  note,
}: {
  id: string;
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  /** Short muted text beside the title (counts, state). */
  note?: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      data-testid={id}
      className="scroll-mt-24 overflow-hidden rounded-2xl border bg-card shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <h2 id={id} className="text-lg font-semibold tracking-tight">
            {title}
          </h2>
          {note && <span className="text-sm text-muted-foreground">{note}</span>}
        </div>
        {aside}
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

const DAY = 86_400_000;
/** Whole days from `from` to `to` (both `YYYY-MM-DD`). */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const TERM_DAYS = 280;

/**
 * GA on a 40-week track with the trimester boundaries (14 and 28 weeks) marked. Past 40 weeks the
 * bar is full and turns amber. Decorative: the GA and EDD are always written out beside it.
 */
export function GaTrack({ days, className }: { days: number; className?: string }) {
  const pct = Math.min(100, Math.max(0, (days / TERM_DAYS) * 100));
  return (
    <div aria-hidden className={cn('relative h-2 rounded-full bg-muted', className)}>
      <div
        className={cn(
          'h-full rounded-full',
          days > TERM_DAYS ? 'bg-amber-500' : 'bg-gradient-to-r from-primary/60 to-primary',
        )}
        style={{ width: `${pct}%` }}
      />
      {[98, 196].map((d) => (
        <span
          key={d}
          className="absolute top-1/2 h-3.5 w-px -translate-y-1/2 bg-border-strong"
          style={{ left: `${(d / TERM_DAYS) * 100}%` }}
        />
      ))}
    </div>
  );
}

/** Initials for a monogram: first letters of the first and last word. */
export const initials = (name: string) => {
  const w = name.trim().split(/\s+/);
  return ((w[0]?.[0] ?? '') + (w.length > 1 ? (w[w.length - 1]?.[0] ?? '') : '')).toUpperCase();
};

const MONOGRAM_TONE = {
  rose: 'bg-rose-50 text-rose-800 ring-rose-600/15',
  sky: 'bg-sky-50 text-sky-800 ring-sky-600/15',
} as const;

/** Initials in a circle: the face of a row in a desk list. */
export function Monogram({
  name,
  tone = 'rose',
}: {
  name: string;
  tone?: keyof typeof MONOGRAM_TONE;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold ring-1',
        MONOGRAM_TONE[tone],
      )}
    >
      {initials(name)}
    </span>
  );
}
