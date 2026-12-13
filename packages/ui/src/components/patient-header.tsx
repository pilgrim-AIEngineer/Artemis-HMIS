import type * as React from 'react';
import { cn } from '../lib/utils';

export interface PatientHeaderFlag {
  label: string;
  tone: 'ok' | 'warn' | 'danger' | 'muted';
}

/**
 * Sticky strip with the patient's identity on every patient screen, so the wrong patient is
 * noticed early (docs/05 §1.12). Presentational: the app passes already-translated text. The
 * mobile number shows its last four digits only.
 */
export function PatientHeader({
  name,
  nameHi,
  ageSex,
  uhid,
  mobileLast4,
  mobileLabel,
  flags = [],
  className,
}: {
  name: string;
  nameHi?: string | null;
  ageSex: string;
  uhid: string;
  mobileLast4?: string | null;
  mobileLabel: string;
  flags?: PatientHeaderFlag[];
  className?: string;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <div
      role="group"
      aria-label={name}
      className={cn(
        'sticky top-0 z-10 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border bg-card/95 px-4 py-3 shadow-card backdrop-blur supports-[backdrop-filter]:bg-card/85',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/10 text-base font-semibold text-primary"
        >
          {initials}
        </span>
        <div className="min-w-0">
          <p className="truncate text-xl leading-tight font-semibold tracking-tight">{name}</p>
          {nameHi && <p className="truncate text-base text-muted-foreground">{nameHi}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-l pl-5 text-base">
        <p className="font-medium">{ageSex}</p>
        <p className="flex items-baseline gap-1.5 tabular-nums">
          <span className="text-sm text-muted-foreground">UHID</span>
          <strong className="font-semibold">{uhid}</strong>
        </p>
        {mobileLast4 && (
          <p className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-sm text-muted-foreground">{mobileLabel}</span>
            <span className="font-medium">••••{mobileLast4}</span>
          </p>
        )}
      </div>
      {flags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {flags.map((f) => (
            <span key={f.label} className={chipClass(f.tone)}>
              {f.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tinted status chip (text + colour, never colour alone: docs/05 §4). */
export function chipClass(tone: PatientHeaderFlag['tone'] | 'info'): string {
  return cn(
    'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ring-inset',
    tone === 'ok' && 'bg-emerald-50 text-emerald-800 ring-emerald-600/25',
    (tone === 'warn' || tone === 'info') && 'bg-indigo-50 text-indigo-800 ring-indigo-600/20',
    tone === 'danger' && 'bg-red-50 text-red-800 ring-red-600/25',
    tone === 'muted' && 'bg-slate-100 text-slate-700 ring-slate-500/20',
  );
}
