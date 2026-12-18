'use client';

import {
  formatDateTime,
  istDateString,
  LAB_REJECT_REASONS,
  tubeColour,
  tubeLabel,
  tubeLetter,
  type LabRejectReason,
  type TubeColour,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { PatientHeader, type PatientHeaderFlag } from '@hmis/ui/components/patient-header';
import { Checkbox } from '@hmis/ui/components/select';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { inferRouterOutputs } from '@trpc/server';
import {
  CircleAlert,
  FlaskConical,
  PenLine,
  RotateCcw,
  Search,
  TestTube,
  TriangleAlert,
  X,
} from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useAgeText } from '@/lib/use-age-text';
import { useErrorText } from '@/lib/use-error-text';
import type { AppRouter } from '@/server/trpc/root';
import { useTRPC } from '@/trpc/client';

type Out = inferRouterOutputs<AppRouter>['labCollect'];
type Row = Out['worklist'][number];
type Visit = Out['visit'];
type PendingTube = Visit['pending'][number];
type Tube = Visit['tubes'][number];
type Tab = 'collect' | 'payment' | 'done';

const tabOf = (r: Row): Tab =>
  r.bucket === 'payment' ? 'payment' : r.bucket === 'done' ? 'done' : 'collect';

/** Cap colours of the usual tubes (a dot beside the tube name). */
const DOT: Record<TubeColour, string> = {
  lavender: 'bg-violet-400',
  red: 'bg-red-500',
  grey: 'bg-slate-400',
  blue: 'bg-sky-400',
  yellow: 'bg-amber-300',
  green: 'bg-emerald-500',
  white: 'bg-white ring-1 ring-slate-300',
};

function TubeDot({ container, className }: { container: string | null; className?: string }) {
  const c = tubeColour(container);
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-3 shrink-0 rounded-full',
        c ? DOT[c] : 'bg-muted-foreground/30',
        className,
      )}
    />
  );
}

/** `10:42` today, else `23-Oct-2026 10:42`. */
const when = (d: Date) =>
  istDateString(d) === istDateString(new Date()) ? formatDateTime(d).slice(-5) : formatDateTime(d);

/**
 * Sample collection (LAB-02, docs/16 §2 step 2). The left list is the day's lab visits: redraws
 * and paid or emergency visits to collect, visits waiting for payment, and visits collected today.
 * The right side shows one visit's tests grouped by tube; collecting a tube shows the number to
 * write on it in large type (tubes are labelled by hand, docs/40 L-1).
 */
export function CollectScreen() {
  const t = useTranslations('lab.collect');
  const tQ = useTranslations('queue');
  const ageText = useAgeText();
  const locale = useLocale();
  const trpc = useTRPC();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const list = useQuery(
    trpc.labCollect.worklist.queryOptions(undefined, { refetchInterval: 15_000 }),
  );
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('collect');

  const rows = list.data ?? [];
  const selectedId = params.get('visit');
  const open = (id: string) => router.replace(`${pathname}?visit=${id}`, { scroll: false });
  const counts: Record<Tab, number> = { collect: 0, payment: 0, done: 0 };
  for (const r of rows) counts[tabOf(r)]++;
  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) =>
    q
      ? [r.patient.name, r.patient.nameHi ?? '', r.patient.uhid, r.visitNo, String(r.labSeq ?? '')]
          .join(' ')
          .toLowerCase()
          .includes(q)
      : tabOf(r) === tab,
  );
  const name = (r: { patient: { name: string; nameHi: string | null } }) =>
    locale === 'hi' && r.patient.nameHi ? r.patient.nameHi : r.patient.name;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{t('title')}</h1>
        <p className="max-w-3xl text-muted-foreground">{t('hint')}</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside className="space-y-3 lg:sticky lg:top-20">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label={t('search')}
              placeholder={t('search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          {!q && (
            <div className="flex rounded-lg bg-muted p-0.5 ring-1 ring-border ring-inset">
              {(['collect', 'payment', 'done'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={tab === k}
                  onClick={() => setTab(k)}
                  className={cn(
                    'min-h-10 flex-1 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors',
                    tab === k && 'bg-card text-foreground shadow-card',
                  )}
                >
                  {t(`tab.${k}`)} <span className="tabular-nums">{counts[k]}</span>
                </button>
              ))}
            </div>
          )}
          <nav
            aria-label={t('listLabel')}
            data-testid="lab-collect-list"
            className="max-h-[calc(100dvh-16rem)] overflow-y-auto rounded-2xl border bg-card shadow-card"
          >
            {list.isLoading && <p className="p-4 text-muted-foreground">{t('loading')}</p>}
            {!list.isLoading && shown.length === 0 && (
              <p className="p-4 text-muted-foreground">{q ? t('noMatch') : t(`empty.${tab}`)}</p>
            )}
            <ul>
              {shown.map((r) => {
                const active = r.encounterId === selectedId;
                return (
                  <li key={r.encounterId}>
                    <button
                      type="button"
                      onClick={() => open(r.encounterId)}
                      aria-current={active || undefined}
                      data-testid="lab-collect-row"
                      className={cn(
                        'relative flex min-h-16 w-full items-center gap-3 border-b px-4 py-3 text-left last:border-b-0 hover:bg-accent/40',
                        active &&
                          'bg-accent/70 before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-primary',
                      )}
                    >
                      <span
                        className={cn(
                          'grid h-11 min-w-11 shrink-0 place-items-center rounded-xl px-1.5 text-base font-bold tabular-nums ring-1 ring-inset',
                          r.labSeq
                            ? 'bg-accent text-primary ring-primary/20'
                            : 'bg-muted text-muted-foreground ring-border',
                        )}
                        aria-label={r.labSeq ? t('labNo', { no: r.labSeq }) : undefined}
                      >
                        {r.labSeq ?? <FlaskConical aria-hidden className="size-5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{name(r)}</span>
                        <span className="block truncate text-sm text-muted-foreground tabular-nums">
                          {ageText(r.patient.dob)} / {tQ(`sex.${r.patient.sex as 'F' | 'M' | 'O'}`)}{' '}
                          · {r.patient.uhid}
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {r.emergency && <Chip tone="danger">{t('chip.emergency')}</Chip>}
                          {r.recollect > 0 && (
                            <Chip tone="warn">{t('chip.redraw', { count: r.recollect })}</Chip>
                          )}
                          {r.ready > 0 && (
                            <Chip tone="ok">{t('chip.ready', { count: r.ready })}</Chip>
                          )}
                          {r.awaitingPayment > 0 && (
                            <Chip tone="muted">
                              {t('chip.unpaid', { count: r.awaitingPayment })}
                            </Chip>
                          )}
                          {r.bucket === 'done' && r.lastCollectedAt && (
                            <Chip tone="muted">
                              {t('chip.done', {
                                count: r.collected,
                                time: when(r.lastCollectedAt),
                              })}
                            </Chip>
                          )}
                          {r.unlinked > 0 && <Chip tone="warn">{t('chip.unlinked')}</Chip>}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        <section aria-live="polite">
          {selectedId ? (
            <VisitPanel key={selectedId} encounterId={selectedId} />
          ) : (
            <div className="grid place-items-center rounded-2xl border border-dashed bg-card/60 px-6 py-16 text-center">
              <TestTube aria-hidden className="mb-3 size-8 text-muted-foreground" />
              <p className="text-lg font-medium">{t('pick')}</p>
              <p className="mt-1 max-w-md text-muted-foreground">{t('pickHint')}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Chip({
  tone,
  children,
}: {
  tone: 'ok' | 'warn' | 'danger' | 'muted';
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        tone === 'ok' && 'bg-emerald-50 text-emerald-800 ring-emerald-600/25',
        tone === 'warn' && 'bg-amber-50 text-amber-800 ring-amber-600/25',
        tone === 'danger' && 'bg-rose-50 text-rose-800 ring-rose-600/25',
        tone === 'muted' && 'bg-muted text-muted-foreground ring-border',
      )}
    >
      {children}
    </span>
  );
}

function VisitPanel({ encounterId }: { encounterId: string }) {
  const t = useTranslations('lab.collect');
  const tQ = useTranslations('queue');
  const ageText = useAgeText();
  const locale = useLocale();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const visit = useQuery(trpc.labCollect.visit.queryOptions({ encounterId }));
  const [written, setWritten] = useState<{ label: string; container: string | null } | null>(null);
  // One reason covers every unpaid tube of this visit: typed once, reused for the next tube.
  const [overrideReason, setOverrideReason] = useState('');

  const update = (v: Visit) => {
    queryClient.setQueryData(trpc.labCollect.visit.queryKey({ encounterId }), v);
    void queryClient.invalidateQueries({ queryKey: trpc.labCollect.worklist.queryKey() });
  };

  if (visit.isLoading) return <p className="text-muted-foreground">{t('loading')}</p>;
  const v = visit.data;
  if (!v) return null;

  const flags: PatientHeaderFlag[] = [];
  if (v.emergency) flags.push({ label: t('chip.emergency'), tone: 'danger' });
  const nextLabel = v.labSeq ? tubeLabel(v.labSeq, tubeLetter(v.tubes.length)) : null;
  const doctor = locale === 'hi' && v.doctorNameHi ? v.doctorNameHi : v.doctorName;

  return (
    <div className="space-y-5" data-testid="lab-visit">
      <PatientHeader
        name={v.patient.name}
        nameHi={v.patient.nameHi}
        ageSex={`${ageText(v.patient.dob)} / ${tQ(`sex.${v.patient.sex as 'F' | 'M' | 'O'}`)}`}
        uhid={v.patient.uhid}
        mobileLabel={t('mobile')}
        flags={flags}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <p className="text-muted-foreground">
          {t('visitLine', { visit: v.visitNo })}
          {doctor && ` · ${doctor}`}
        </p>
        {v.labNumber && (
          <p className="text-sm text-muted-foreground" data-testid="lab-number">
            {t('labNumber')}{' '}
            <span className="font-mono font-semibold text-foreground">{v.labNumber}</span>
          </p>
        )}
      </div>

      {written && (
        <div
          role="status"
          data-testid="lab-write-label"
          className="relative flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border-2 border-primary/30 bg-accent/60 p-5 shadow-raised"
        >
          <PenLine aria-hidden className="size-7 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-muted-foreground">{t('writeOnTube')}</p>
            <p className="font-mono text-5xl leading-none font-bold tracking-tight tabular-nums">
              {written.label}
            </p>
          </div>
          {written.container && (
            <p className="flex items-center gap-2 text-lg font-medium">
              <TubeDot container={written.container} className="size-4" />
              {written.container}
            </p>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('dismiss')}
            onClick={() => setWritten(null)}
            className="absolute top-2 right-2"
          >
            <X aria-hidden className="size-4" />
          </Button>
        </div>
      )}

      {v.unlinked.length > 0 && (
        <p className="flex gap-2 rounded-xl border border-amber-600/25 bg-amber-50 p-4 text-amber-900">
          <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
          {t('unlinked', { names: v.unlinked.join(', ') })}
        </p>
      )}

      <section className="space-y-3" aria-labelledby="lab-to-collect">
        <h2 id="lab-to-collect" className="text-lg font-semibold tracking-tight">
          {t('toCollect')}
        </h2>
        {v.pending.length === 0 ? (
          <p className="rounded-2xl border bg-card p-5 text-muted-foreground shadow-card">
            {v.tubes.length ? t('allCollected') : t('nothingOrdered')}
          </p>
        ) : (
          <ul className="space-y-3">
            {v.pending.map((tube) => (
              <PendingTubeCard
                // A new set of tests (after a part collection or a rejection) starts all ticked.
                key={`${tube.key}|${tube.tests.map((x) => x.labTestId).join(',')}`}
                tube={tube}
                encounterId={encounterId}
                nextLabel={nextLabel}
                reason={overrideReason}
                onReason={setOverrideReason}
                onCollected={(label, next) => {
                  setWritten({ label, container: tube.container });
                  update(next);
                }}
              />
            ))}
          </ul>
        )}
      </section>

      {v.tubes.length > 0 && (
        <section className="space-y-3" aria-labelledby="lab-tubes">
          <h2 id="lab-tubes" className="text-lg font-semibold tracking-tight">
            {t('tubes')}
          </h2>
          <ul className="space-y-2" data-testid="lab-tubes">
            {[...v.tubes].reverse().map((tube) => (
              <TubeCard
                key={tube.id}
                tube={tube}
                onRejected={(next) => {
                  setWritten(null);
                  update(next);
                }}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function PendingTubeCard({
  tube,
  encounterId,
  nextLabel,
  reason,
  onReason,
  onCollected,
}: {
  tube: PendingTube;
  encounterId: string;
  nextLabel: string | null;
  reason: string;
  onReason: (reason: string) => void;
  onCollected: (label: string, visit: Visit) => void;
}) {
  const t = useTranslations('lab.collect');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const keyOf = (x: PendingTube['tests'][number]) => `${x.clinicalOrderId}:${x.labTestId}`;
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(tube.tests.map(keyOf)));
  const chosen = tube.tests.filter((x) => ticked.has(keyOf(x)));
  const unpaid = chosen.filter((x) => !x.basis && !x.recollect);
  const redraw = tube.tests.some((x) => x.recollect);
  const collect = useMutation(
    trpc.labCollect.collect.mutationOptions({
      onSuccess: (res) => {
        onCollected(res.label, res.visit);
      },
    }),
  );
  const submit = () =>
    collect.mutate({
      encounterId,
      items: chosen.map((x) => ({ clinicalOrderId: x.clinicalOrderId, labTestId: x.labTestId })),
      overrideReason: unpaid.length ? reason : null,
    });
  const blocked = chosen.length === 0 || (unpaid.length > 0 && reason.trim().length < 3);

  return (
    <li
      className={cn('rounded-2xl border bg-card shadow-card', redraw && 'border-amber-600/40')}
      data-testid="lab-pending-tube"
    >
      <div className="flex flex-wrap items-center gap-3 border-b px-5 py-3">
        <TubeDot container={tube.container} className="size-4" />
        <p className="text-lg font-semibold">{tube.container ?? t('noTube')}</p>
        {tube.sampleType && <p className="text-muted-foreground">{tube.sampleType}</p>}
        {redraw && (
          <span className="ml-auto flex items-center gap-1 text-sm font-medium text-amber-800">
            <RotateCcw aria-hidden className="size-4" />
            {t('redraw')}
          </span>
        )}
      </div>
      <ul className="divide-y">
        {tube.tests.map((x) => {
          const k = keyOf(x);
          return (
            <li key={k}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 px-5 py-2">
                <Checkbox
                  checked={ticked.has(k)}
                  onChange={(e) =>
                    setTicked((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(k);
                      else n.delete(k);
                      return n;
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{x.name}</span>
                  {x.panelName && (
                    <span className="ml-2 text-sm text-muted-foreground">{x.panelName}</span>
                  )}
                </span>
                {x.recollect ? (
                  <Chip tone="warn">{t('basis.redraw')}</Chip>
                ) : x.basis === 'paid' ? (
                  <Chip tone="ok">{t('basis.paid')}</Chip>
                ) : x.basis === 'emergency' ? (
                  <Chip tone="danger">{t('basis.emergency')}</Chip>
                ) : (
                  <Chip tone="warn">{t('basis.unpaid')}</Chip>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {tube.container === null && tube.sampleType === null && (
        <p className="border-t px-5 py-2 text-sm text-muted-foreground">{t('noTubeHint')}</p>
      )}
      <div className="space-y-3 border-t bg-muted/30 px-5 py-4">
        {unpaid.length > 0 && (
          <div className="space-y-2 rounded-xl border border-amber-600/25 bg-amber-50 p-3">
            <p className="flex gap-2 text-sm text-amber-900">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {t('unpaidWarning', { count: unpaid.length })}
            </p>
            <Input
              aria-label={t('reason')}
              placeholder={t('reasonPlaceholder')}
              value={reason}
              maxLength={200}
              onChange={(e) => onReason(e.target.value)}
            />
          </div>
        )}
        {collect.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorText(collect.error)}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {chosen.length < tube.tests.length && chosen.length > 0 && (
            <p className="mr-auto text-sm text-muted-foreground">
              {t('partial', { count: tube.tests.length - chosen.length })}
            </p>
          )}
          <Button
            size="lg"
            onClick={submit}
            disabled={blocked || collect.isPending}
            variant={unpaid.length ? 'outline' : 'default'}
          >
            <TestTube aria-hidden className="size-5" />
            {unpaid.length
              ? t('collectAnyway')
              : nextLabel
                ? t('collectedAs', { label: nextLabel })
                : t('collected')}
          </Button>
        </div>
      </div>
    </li>
  );
}

function TubeCard({ tube, onRejected }: { tube: Tube; onRejected: (v: Visit) => void }) {
  const t = useTranslations('lab.collect');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<LabRejectReason | null>(null);
  const [note, setNote] = useState('');
  const reject = useMutation(
    trpc.labCollect.reject.mutationOptions({
      onSuccess: (v) => {
        setRejecting(false);
        onRejected(v);
      },
    }),
  );
  const rejected = tube.state === 'rejected';

  return (
    <li
      className={cn('rounded-2xl border bg-card shadow-card', rejected && 'bg-muted/40')}
      data-testid="lab-tube"
      data-state={tube.state}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <p
          className={cn(
            'font-mono text-2xl font-bold tabular-nums',
            rejected && 'text-muted-foreground line-through',
          )}
        >
          {tube.label}
        </p>
        <p className="flex items-center gap-2 font-medium">
          <TubeDot container={tube.container} />
          {tube.container ?? t('noTube')}
        </p>
        <p className="min-w-0 flex-1 truncate text-muted-foreground">
          {tube.tests.map((x) => x.name).join(', ')}
        </p>
        {!rejected && !rejecting && (
          <Button variant="ghost" onClick={() => setRejecting(true)}>
            {t('reject')}
          </Button>
        )}
      </div>
      <p className="border-t px-5 py-2 text-sm text-muted-foreground">
        {t('collectedBy', { name: tube.collectedByName, time: when(tube.collectedAt) })}
        {tube.replacesLetter && ` · ${t('replaces', { letter: tube.replacesLetter })}`}
        {tube.overrideReason && ` · ${t('beforePayment', { reason: tube.overrideReason })}`}
      </p>
      {tube.reject && (
        <p className="border-t px-5 py-2 text-sm text-rose-800">
          {t('rejectedBy', {
            reason: t(`rejectReason.${tube.reject.reason}`),
            name: tube.reject.byName,
            time: when(tube.reject.at),
          })}
          {tube.reject.note && ` — ${tube.reject.note}`}
          {' · '}
          {tube.replacedByLetter
            ? t('redrawnAs', { letter: tube.replacedByLetter })
            : t('awaitingRedraw')}
        </p>
      )}
      {rejecting && (
        <div className="space-y-3 border-t bg-muted/30 px-5 py-4" data-testid="lab-reject-form">
          <p className="font-medium">{t('rejectTitle')}</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('rejectTitle')}>
            {LAB_REJECT_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reason === r}
                onClick={() => setReason(r)}
                className={cn(
                  'min-h-11 rounded-lg border bg-card px-3 text-sm font-medium transition-colors hover:bg-accent/40',
                  reason === r && 'border-primary bg-accent text-primary ring-1 ring-primary',
                )}
              >
                {t(`rejectReason.${r}`)}
              </button>
            ))}
          </div>
          <Input
            aria-label={t('rejectNote')}
            placeholder={reason === 'other' ? t('rejectNoteRequired') : t('rejectNote')}
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
          {reject.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorText(reject.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRejecting(false)}>
              {t('keep')}
            </Button>
            <Button
              variant="destructive"
              disabled={!reason || (reason === 'other' && !note.trim()) || reject.isPending}
              onClick={() => reason && reject.mutate({ sampleId: tube.id, reason, note })}
            >
              {t('rejectConfirm')}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
