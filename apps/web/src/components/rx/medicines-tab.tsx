'use client';

import {
  DRUG_FORMS,
  DURATION_UNITS,
  fillFromHabit,
  FREQUENCY_CODES,
  lineHasDosing,
  matchTemplates,
  parseRxShorthand,
  RX_ROUTES,
  RX_TIMINGS,
  type DrugForm,
  templateCommand,
  type RxHabit,
  type RxPhrasesOverride,
  type RxTemplateView,
  type RxWarning,
} from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { DrugPicker, type DrugPickerOption } from '@hmis/ui/components/drug-picker';
import { Input } from '@hmis/ui/components/input';
import { cn } from '@hmis/ui/lib/utils';
import { keepPreviousData, skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import type { inferRouterOutputs } from '@trpc/server';
import {
  CornerDownLeft,
  LoaderCircle,
  Pill,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { WarningText } from './warning-text';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useDebounced } from '@/lib/use-debounced';
import type { AppRouter } from '@/server/trpc/root';
import { useTRPC } from '@/trpc/client';
import {
  drugLabel,
  rowFromParsed,
  shownInstruction,
  shownQuantity,
  type DrugChoice,
  type RxRow,
} from './rx-state';

type Hit = inferRouterOutputs<AppRouter>['rx']['searchDrugs'][number];
type RxT = ReturnType<typeof useTranslations<'rx'>>;

/** One empty list, so "no results" keeps its identity between renders. */
const NO_HITS: Hit[] = [];
const NO_HABITS: RxHabit[] = [];

const selectClass =
  'min-h-11 w-full rounded-lg border border-input bg-card px-2 text-base shadow-xs outline-none focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15';

/** The drug search behind a typed name (debounced, previous results kept while typing). */
function useDrugSearch(encounterId: string, text: string, form: DrugForm | null) {
  const trpc = useTRPC();
  const q = useDebounced(text.trim(), 200);
  const query = useQuery(
    trpc.rx.searchDrugs.queryOptions(q.length >= 2 ? { encounterId, q, form } : skipToken, {
      placeholderData: keepPreviousData,
      staleTime: 60_000,
    }),
  );
  // Results belong to the text on screen only once the debounce caught up and the fetch landed.
  const settled = q === text.trim() && !query.isFetching;
  const hits = q.length >= 2 ? (query.data ?? NO_HITS) : NO_HITS;
  return { hits, settled, loading: query.isFetching };
}

/**
 * Lines Enter took before their drug lookup landed. A fast typist presses Enter and goes straight
 * on to the next line, so the line is taken off the input at once and resolved here, in the order
 * it was typed, against the best match of its own lookup (the row that the preview would have
 * shown). Nothing typed later can leak into it. Lives in the screen, not the entry, so switching
 * tabs never loses a line; saving waits until the queue is empty.
 */
export function useLineQueue(encounterId: string, onAdd: (r: RxRow) => void) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<readonly string[]>([]);
  const busy = useRef(false);
  const addRef = useRef(onAdd);
  const mounted = useRef(true);
  useEffect(() => {
    addRef.current = onAdd;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const head = pending[0];
    if (head === undefined || busy.current) return;
    busy.current = true;
    const parsed = parseRxShorthand(head);
    const q = parsed.drugText.trim();
    const lookup: Promise<readonly Hit[]> =
      q.length >= 2
        ? queryClient
            .fetchQuery(
              trpc.rx.searchDrugs.queryOptions(
                { encounterId, q, form: parsed.form },
                { staleTime: 60_000 },
              ),
            )
            // Offline or a server error: the line is kept as typed and flagged like any
            // unmatched name, exactly as the on-screen path does after a failed lookup.
            .catch(() => NO_HITS)
        : Promise.resolve(NO_HITS);
    void lookup.then((found) => {
      busy.current = false;
      if (!mounted.current) return;
      const best = found[0];
      addRef.current(rowFromParsed(parsed, best ? toChoice(best) : null));
      setPending((xs) => xs.slice(1));
    });
  }, [pending, encounterId, queryClient, trpc]);
  const enqueue = useCallback((line: string) => setPending((xs) => [...xs, line]), []);
  return { pending, enqueue };
}

const toChoice = (h: Hit): DrugChoice => ({
  id: h.id,
  brandName: h.brandName,
  genericName: h.genericName,
  strength: h.strength,
  form: h.form,
});

function hitOption(t: RxT, h: Hit): DrugPickerOption {
  return {
    id: h.id,
    label: drugLabel(h),
    detail: [h.genericName !== h.brandName ? h.genericName : null, t(`forms.${h.form}`)]
      .filter(Boolean)
      .join(' · '),
    badge: h.uses > 0 ? t('med.oftenUsed') : !h.isStocked ? t('med.notStocked') : null,
  };
}

/** `1-0-1 · After food · 5 days` for a usual way of writing a drug. */
function habitText(t: RxT, h: RxHabit): string {
  return [
    h.doseText,
    h.pattern ?? (h.frequencyCode ? t(`codes.${h.frequencyCode}`) : null),
    h.timing ? t(`timings.${h.timing}`) : null,
    h.route && h.route !== 'oral' ? t(`routes.${h.route}`) : null,
    h.durationValue && h.durationUnit
      ? t(`durations.${h.durationUnit}`, { n: h.durationValue })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The shorthand line (docs/11 §2.3): typed, parsed as you type, matched to the drug master; the
 * parsed row is shown for confirmation and Enter adds it. ↑/↓ choose another match (the last
 * choice is "as typed"). Pressing Enter before the lookup has landed waits for it, so a fast
 * typist never gets a free-text row by accident.
 *
 * Predictive entry (OPD-08): when only the drug is typed, the doctor's usual ways of writing it
 * are offered and Tab takes the first (what was typed always wins). A line starting with `/` lists
 * the Rx templates; Enter applies the chosen one.
 */
export function ShorthandEntry({
  encounterId,
  line,
  onLineChange,
  onAdd,
  phrases,
  inputRef,
  disabled,
  templates = [],
  onApplyTemplate,
  pending = [],
  onQueue,
}: {
  encounterId: string;
  line: string;
  onLineChange: (v: string) => void;
  onAdd: (r: RxRow) => void;
  phrases: RxPhrasesOverride;
  inputRef: React.RefObject<HTMLInputElement | null>;
  disabled?: boolean;
  templates?: readonly RxTemplateView[];
  onApplyTemplate?: (t: RxTemplateView) => void;
  /** Lines taken by Enter that wait for their lookup (useLineQueue), shown in typed order. */
  pending?: readonly string[];
  /** Takes a line whose lookup has not landed yet; without it, Enter waits on screen. */
  onQueue?: (line: string) => void;
}) {
  const t = useTranslations('rx');
  const command = templateCommand(line);
  const parsed = useMemo(() => parseRxShorthand(command === null ? line : ''), [line, command]);
  const search = useDrugSearch(encounterId, parsed.drugText, parsed.form);
  const { settled, loading } = search;
  // Matches only count for the text on screen: while its lookup runs, the previous drug's
  // results are neither shown nor chosen (they once previewed "Iron" for a typed "calcium").
  const hits = settled ? search.hits : NO_HITS;
  const [pick, setPick] = useState(0);
  // Without a queue: the line Enter was pressed on, added once its own lookup lands.
  const [waiting, setWaiting] = useState<string | null>(null);
  const [habitPick, setHabitPick] = useState<number | null>(null);
  // A new result list starts at its best match (adjusted during render, not in an effect).
  const [seen, setSeen] = useState(hits);
  if (seen !== hits) {
    setSeen(hits);
    setPick(0);
  }
  const choice = pick < hits.length ? hits[pick]! : null;
  const habits = choice && !lineHasDosing(parsed) ? choice.habits : NO_HABITS;
  // Another drug (or a line that now says how to take it) drops the chosen suggestion.
  const [habitsSeen, setHabitsSeen] = useState(habits);
  if (habitsSeen !== habits) {
    setHabitsSeen(habits);
    setHabitPick(null);
  }
  const habit = habitPick !== null ? (habits[habitPick] ?? null) : null;
  const base =
    line.trim() && command === null
      ? rowFromParsed(parsed, choice ? toChoice(choice) : null)
      : null;
  const preview = base && habit ? fillFromHabit(base, habit) : base;

  // ---- templates after `/`
  const matches = useMemo(
    () => (command === null ? [] : matchTemplates(templates, command)),
    [templates, command],
  );
  const [tplPick, setTplPick] = useState(0);
  const [tplSeen, setTplSeen] = useState(matches);
  if (tplSeen !== matches) {
    setTplSeen(matches);
    setTplPick(0);
  }
  const applyTemplate = (tpl: RxTemplateView | undefined) => {
    if (!tpl || !onApplyTemplate) return;
    onApplyTemplate(tpl);
    onLineChange('');
  };

  const accept = () => {
    if (!preview) return;
    onAdd(preview);
    onLineChange('');
    setWaiting(null);
    setHabitPick(null);
  };
  /** Enter / Add: now if the line's own lookup is in (and nothing waits before it), else queued. */
  const take = () => {
    if (!line.trim()) return;
    const lookupDue = parsed.drugText.length >= 2 && !settled;
    if (onQueue && (lookupDue || pending.length > 0)) {
      onQueue(line);
      onLineChange('');
      setHabitPick(null);
    } else if (lookupDue) setWaiting(line);
    else accept();
  };
  useEffect(() => {
    // Enter was pressed while the lookup ran: add the row once it has landed, but only for the
    // line Enter was pressed on (typing on cancels the wait instead of adding a half line).
    if (waiting === null || waiting !== line || !settled) return;
    const id = setTimeout(accept, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `accept` reads the settled state
  }, [waiting, settled, line]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (command !== null) {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyTemplate(matches[tplPick]);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setTplPick((p) => Math.min(p + 1, Math.max(matches.length - 1, 0)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setTplPick((p) => Math.max(p - 1, 0));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onLineChange('');
      }
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey && habits.length > 0 && habitPick === null) {
      // First Tab takes the usual dose; the next Tab moves on as usual.
      e.preventDefault();
      setHabitPick(0);
    } else if (e.key === 'Escape' && habitPick !== null) {
      e.preventDefault();
      setHabitPick(null);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      take();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setPick((p) => Math.min(p + 1, hits.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setPick((p) => Math.max(p - 1, 0));
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label htmlFor="rx-line" className="text-sm font-semibold text-foreground/80">
          {t('med.lineLabel')}
        </label>
        <div className="relative">
          <Pill
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="rx-line"
            ref={inputRef}
            value={line}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('med.linePlaceholder')}
            aria-describedby="rx-line-hint"
            className="min-h-14 rounded-xl pr-32 pl-12 font-mono text-xl shadow-sm"
            onChange={(e) => {
              setWaiting(null);
              onLineChange(e.target.value);
            }}
            onKeyDown={onKeyDown}
          />
          <Button
            type="button"
            variant="secondary"
            className="absolute top-1/2 right-1.5 -translate-y-1/2 active:-translate-y-1/2"
            disabled={disabled || (command === null ? !preview : matches.length === 0)}
            onClick={() => (command !== null ? applyTemplate(matches[tplPick]) : take())}
          >
            <CornerDownLeft aria-hidden />
            {command !== null ? t('tpl.apply') : t('med.add')}
          </Button>
        </div>
        <p id="rx-line-hint" className="text-sm text-muted-foreground">
          {t('med.lineHint')} {templates.length > 0 && t('tpl.lineHint')}
        </p>
      </div>

      {pending.length > 0 && (
        <ul
          aria-live="polite"
          aria-label={t('med.adding')}
          data-testid="rx-pending"
          className="space-y-1 rounded-xl bg-accent/60 px-4 py-2.5 ring-1 ring-primary/15 ring-inset"
        >
          {pending.map((p, i) => (
            <li key={i} className="flex items-center gap-2 font-mono text-muted-foreground">
              <LoaderCircle aria-hidden className="size-4 animate-spin text-primary" />
              {t('med.addingLine', { line: p })}
            </li>
          ))}
        </ul>
      )}

      {command !== null && (
        <div
          aria-live="polite"
          data-testid="rx-template-matches"
          className="relative space-y-1.5 overflow-hidden rounded-xl border bg-card py-3 pr-4 pl-5 shadow-raised before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary"
        >
          {matches.length === 0 ? (
            <p className="text-lg text-muted-foreground">
              {templates.length === 0 ? t('tpl.noneYet') : t('tpl.noMatch')}
            </p>
          ) : (
            <ul className="space-y-1" aria-label={t('tpl.matches')}>
              {matches.slice(0, 8).map((m, i) => (
                <li key={m.id}>
                  <button
                    type="button"
                    aria-pressed={i === tplPick}
                    onClick={() => applyTemplate(m)}
                    className={cn(
                      'flex min-h-11 w-full items-baseline gap-3 rounded-md border px-3 text-left text-base outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                      i === tplPick
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-input bg-background',
                    )}
                  >
                    <span className="font-mono font-semibold">{m.code}</span>
                    <span className="font-medium">{m.name}</span>
                    <span className="ml-auto text-sm opacity-80">{templateSummary(t, m)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {preview && (
        <div
          aria-live="polite"
          data-testid="rx-preview"
          className="relative space-y-1.5 overflow-hidden rounded-xl border bg-card py-3 pr-4 pl-5 shadow-raised before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary"
        >
          <p className="flex items-center gap-1.5 eyebrow">
            {(waiting !== null || loading) && (
              <LoaderCircle aria-hidden className="size-3.5 animate-spin text-primary" />
            )}
            {waiting !== null || loading ? t('med.searching') : t('med.previewTitle')}
          </p>
          <p className="text-lg font-semibold tracking-tight" data-testid="rx-preview-drug">
            {preview.drugName}
            {!choice && preview.drugName && (
              <span className="ml-2 text-base font-normal text-amber-900">
                ({t('med.asTyped')})
              </span>
            )}
          </p>
          <p className="text-base tabular-nums">
            {[
              preview.doseText,
              preview.pattern,
              preview.frequencyCode && !preview.pattern
                ? t(`codes.${preview.frequencyCode}`)
                : null,
              preview.timing ? t(`timings.${preview.timing}`) : null,
              preview.route ? t(`routes.${preview.route}`) : null,
              preview.durationValue && preview.durationUnit
                ? t(`durations.${preview.durationUnit}`, { n: preview.durationValue })
                : null,
            ]
              .filter(Boolean)
              .join(' · ') || t('med.nothingParsed')}
            {shownQuantity(preview) !== null && (
              <span className="ml-3 font-semibold">
                {t('med.qtyShort', { n: shownQuantity(preview)! })}
              </span>
            )}
            {habit && (
              <span className="ml-3 rounded bg-primary/10 px-2 text-base font-medium text-primary">
                {t('med.usualApplied')}
              </span>
            )}
          </p>
          <p className="text-[0.9375rem] text-muted-foreground" lang="hi">
            {shownInstruction(preview, 'hi', phrases)}
          </p>
          {habits.length > 0 && (
            <div className="space-y-1" data-testid="rx-habits">
              <p className="text-sm font-medium text-muted-foreground">
                {habit ? t('med.usualOther') : t('med.usualHint')}
              </p>
              <ul className="flex flex-wrap gap-2" aria-label={t('med.usualLabel')}>
                {habits.map((h, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      aria-pressed={i === habitPick}
                      onClick={() => {
                        setHabitPick(i === habitPick ? null : i);
                        inputRef.current?.focus();
                      }}
                      className={cn(
                        'min-h-11 rounded-md border px-3 text-base tabular-nums outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                        i === habitPick
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-dashed border-primary/60 bg-background',
                      )}
                    >
                      {i === 0 && habitPick === null && (
                        <kbd className="mr-2 rounded border px-1 text-xs">Tab</kbd>
                      )}
                      {habitText(t, h)}
                      <span className="ml-2 text-sm opacity-70">×{h.uses}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {hits.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('med.matches')}>
              {[...hits.slice(0, 5), null].map((h, i) => (
                <li key={h?.id ?? 'typed'}>
                  <button
                    type="button"
                    aria-pressed={i === pick}
                    onClick={() => setPick(h ? i : hits.length)}
                    className={cn(
                      'min-h-11 pressable rounded-lg border px-3 text-[0.9375rem] font-medium outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                      (h ? i === pick : pick >= hits.length)
                        ? 'border-primary bg-accent text-accent-foreground ring-1 ring-primary'
                        : 'border-border-strong bg-card hover:bg-muted',
                    )}
                  >
                    {h ? drugLabel(h) : t('med.asTyped')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** `4 medicines · 3 tests · follow-up 30 days` */
export function templateSummary(t: RxT, m: Pick<RxTemplateView, 'body' | 'services'>): string {
  return [
    m.body.items.length > 0 ? t('tpl.countMeds', { count: m.body.items.length }) : null,
    m.services.length > 0 ? t('tpl.countOrders', { count: m.services.length }) : null,
    m.body.followUpDays ? t('tpl.followUpDays', { n: m.body.followUpDays }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The drug of a grid row: change it by searching the master again, or keep the free text. */
function RowDrug({
  encounterId,
  row,
  index,
  onChange,
}: {
  encounterId: string;
  row: RxRow;
  index: number;
  onChange: (patch: Partial<RxRow>) => void;
}) {
  const t = useTranslations('rx');
  const [text, setText] = useState(row.drugName);
  const [editing, setEditing] = useState(false);
  const { hits, loading } = useDrugSearch(encounterId, editing ? text : '', row.form);
  if (!editing && text !== row.drugName) setText(row.drugName);
  return (
    <DrugPicker
      id={`rx-drug-${row.key}`}
      value={text}
      onValueChange={(v) => {
        setText(v);
        setEditing(true);
      }}
      options={hits.map((h) => hitOption(t, h))}
      loading={loading}
      onPick={(o) => {
        const h = hits.find((x) => x.id === o.id)!;
        setEditing(false);
        onChange({
          drugId: h.id,
          drugName: drugLabel(h),
          genericName: h.genericName,
          strength: h.strength,
          form: h.form,
        });
      }}
      onFreeText={(v) => {
        setEditing(false);
        onChange({ drugId: null, drugName: v, genericName: null, strength: null });
      }}
      inputClassName="min-h-11 -ml-2 border-transparent bg-transparent px-2 text-lg font-semibold tracking-tight shadow-none hover:border-input hover:bg-card focus-visible:bg-card"
      labels={{
        label: t('med.drugOfRow', { n: index + 1 }),
        list: t('med.matches'),
        loading: t('med.searching'),
        freeText: (v) => t('med.freeTextOption', { text: v }),
      }}
    />
  );
}

/** One row of the medicines grid: every field stays editable after the shorthand parse. */
function RowEditor({
  encounterId,
  row,
  index,
  phrases,
  warnings,
  onChange,
  onRemove,
  disabled,
}: {
  encounterId: string;
  row: RxRow;
  index: number;
  phrases: RxPhrasesOverride;
  warnings: RxWarning[];
  onChange: (patch: Partial<RxRow>) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations('rx');
  // Dose, timing and quantity open on demand; a row the checks flagged opens by itself.
  const [open, setOpen] = useState(warnings.length > 0);
  const id = (f: string) => `rx-${f}-${row.key}`;
  const qty = shownQuantity(row);
  const nullable = (v: string) => (v.trim() ? v : null);
  const field = (f: string, label: string, el: React.ReactNode, wide = false) => (
    <div className={cn('space-y-1', wide && 'sm:col-span-2')}>
      <label htmlFor={id(f)} className="text-sm font-medium text-muted-foreground">
        {label}
      </label>
      {el}
    </div>
  );
  const summary = [
    row.doseText,
    row.pattern ?? (row.frequencyCode ? t(`codes.${row.frequencyCode}`) : null),
    row.timing ? t(`timings.${row.timing}`) : null,
    row.route && row.route !== 'oral' ? t(`routes.${row.route}`) : null,
    row.durationValue && row.durationUnit
      ? t(`durations.${row.durationUnit}`, { n: row.durationValue })
      : null,
  ].filter((x): x is string => !!x);
  return (
    <li
      className={cn(
        'group/row rounded-xl border bg-card px-3 py-2.5 shadow-card transition-shadow duration-150',
        warnings.length > 0 && 'border-amber-500/60 ring-1 ring-amber-500/20',
        open && 'shadow-raised',
      )}
      data-testid="rx-row"
      aria-label={t('med.rowLabel', { n: index + 1, drug: row.drugName })}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="mt-1.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold text-muted-foreground tabular-nums ring-1 ring-border ring-inset"
        >
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <RowDrug encounterId={encounterId} row={row} index={index} onChange={onChange} />
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
            {summary.map((x, i) => (
              <span
                key={i}
                className={cn(
                  'rounded-md bg-muted px-2 py-0.5 text-sm font-medium text-foreground/80 ring-1 ring-border ring-inset',
                  i === 0 && /^[0-9½-]+$/.test(x) && 'font-mono tracking-tight',
                )}
              >
                {x}
              </span>
            ))}
            {!row.drugId && (
              <span className="rounded-md bg-amber-50 px-2 py-0.5 text-sm font-medium text-amber-900 ring-1 ring-amber-600/25 ring-inset">
                {t('med.freeTextFlag')}
              </span>
            )}
          </div>
          <p
            className="mt-1.5 text-[0.9375rem] text-muted-foreground"
            lang="hi"
            data-testid="rx-row-hindi"
          >
            {shownInstruction(row, 'hi', phrases)}
            {qty !== null && (
              <span className="ml-2 font-semibold text-foreground">
                {t('med.qtyShort', { n: qty })}
              </span>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={open ? 'secondary' : 'ghost'}
            aria-expanded={open}
            aria-controls={id('details')}
            onClick={() => setOpen((o) => !o)}
          >
            <SlidersHorizontal aria-hidden />
            <span className="sr-only sm:not-sr-only">{t('med.edit')}</span>
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={disabled}
            aria-label={t('med.remove', { n: index + 1 })}
            onClick={onRemove}
            className="text-muted-foreground hover:bg-red-50 hover:text-destructive"
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
      {open && (
        <div
          id={id('details')}
          className="mt-3 ml-11 grid gap-3 rounded-lg bg-muted/60 p-3 ring-1 ring-border ring-inset sm:grid-cols-3 lg:grid-cols-6"
        >
          {field(
            'form',
            t('fields.form'),
            <select
              id={id('form')}
              className={selectClass}
              value={row.form ?? ''}
              onChange={(e) => onChange({ form: (e.target.value || null) as DrugForm | null })}
            >
              <option value="">—</option>
              {DRUG_FORMS.map((f) => (
                <option key={f} value={f}>
                  {t(`forms.${f}`)}
                </option>
              ))}
            </select>,
          )}
          {field(
            'dose',
            t('fields.dose'),
            <Input
              id={id('dose')}
              value={row.doseText ?? ''}
              onChange={(e) => onChange({ doseText: nullable(e.target.value) })}
            />,
          )}
          {field(
            'pattern',
            t('fields.pattern'),
            <Input
              id={id('pattern')}
              value={row.pattern ?? ''}
              placeholder="1-0-1"
              className="font-mono tabular-nums"
              onChange={(e) => onChange({ pattern: nullable(e.target.value) })}
            />,
          )}
          {field(
            'code',
            t('fields.frequency'),
            <select
              id={id('code')}
              className={selectClass}
              value={row.frequencyCode ?? ''}
              onChange={(e) =>
                onChange({ frequencyCode: (e.target.value || null) as RxRow['frequencyCode'] })
              }
            >
              <option value="">—</option>
              {FREQUENCY_CODES.map((c) => (
                <option key={c} value={c}>
                  {t(`codes.${c}`)}
                </option>
              ))}
            </select>,
          )}
          {field(
            'timing',
            t('fields.timing'),
            <select
              id={id('timing')}
              className={selectClass}
              value={row.timing ?? ''}
              onChange={(e) => onChange({ timing: (e.target.value || null) as RxRow['timing'] })}
            >
              <option value="">—</option>
              {RX_TIMINGS.map((c) => (
                <option key={c} value={c}>
                  {t(`timings.${c}`)}
                </option>
              ))}
            </select>,
          )}
          {field(
            'route',
            t('fields.route'),
            <select
              id={id('route')}
              className={selectClass}
              value={row.route ?? ''}
              onChange={(e) => onChange({ route: (e.target.value || null) as RxRow['route'] })}
            >
              <option value="">—</option>
              {RX_ROUTES.map((c) => (
                <option key={c} value={c}>
                  {t(`routes.${c}`)}
                </option>
              ))}
            </select>,
          )}
          {field(
            'duration',
            t('fields.duration'),
            <div className="flex gap-2">
              <Input
                id={id('duration')}
                inputMode="numeric"
                className="w-20 tabular-nums"
                value={row.durationValue ?? ''}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  const v = e.target.value.trim() && Number.isInteger(n) && n > 0 ? n : null;
                  onChange({
                    durationValue: v,
                    durationUnit: v ? (row.durationUnit ?? 'd') : null,
                  });
                }}
              />
              <select
                aria-label={t('fields.durationUnit')}
                className={selectClass}
                value={row.durationUnit ?? ''}
                disabled={!row.durationValue}
                onChange={(e) =>
                  onChange({ durationUnit: (e.target.value || null) as RxRow['durationUnit'] })
                }
              >
                {DURATION_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {t(`units.${u}`)}
                  </option>
                ))}
              </select>
            </div>,
          )}
          {field(
            'qty',
            t('fields.qty'),
            <Input
              id={id('qty')}
              inputMode="decimal"
              className="tabular-nums"
              value={row.quantity ?? ''}
              placeholder={qty === null ? '—' : String(qty)}
              onChange={(e) => {
                const n = Number(e.target.value);
                onChange({ quantity: e.target.value.trim() && n >= 0 ? n : null });
              }}
            />,
          )}
          {field(
            'hi',
            t('fields.hindi'),
            <Input
              id={id('hi')}
              lang="hi"
              value={row.instructionsHi ?? ''}
              placeholder={shownInstruction({ ...row, instructionsHi: null }, 'hi', phrases)}
              onChange={(e) => onChange({ instructionsHi: nullable(e.target.value) })}
            />,
            true,
          )}
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="mt-2 ml-11 space-y-1" data-testid="rx-row-warnings">
          {warnings.map((w) => (
            <li
              key={w.code}
              className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-[0.9375rem] font-medium text-amber-950 ring-1 ring-amber-600/25 ring-inset"
            >
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <WarningText warning={w} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function MedicinesGrid({
  encounterId,
  rows,
  warnings,
  phrases,
  onChange,
  disabled,
}: {
  encounterId: string;
  rows: RxRow[];
  warnings: RxWarning[];
  phrases: RxPhrasesOverride;
  onChange: (rows: RxRow[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('rx');
  const listRef = useRef<HTMLOListElement>(null);
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border-strong px-6 py-8 text-center text-muted-foreground">
        {t('med.empty')}
      </p>
    );
  }
  return (
    <ol ref={listRef} className="space-y-2" aria-label={t('med.listLabel')}>
      {rows.map((r, i) => (
        <RowEditor
          key={r.key}
          encounterId={encounterId}
          row={r}
          index={i}
          phrases={phrases}
          disabled={disabled}
          warnings={warnings.filter((w) => w.row === i)}
          onChange={(patch) =>
            onChange(rows.map((x) => (x.key === r.key ? { ...x, ...patch } : x)))
          }
          onRemove={() => onChange(rows.filter((x) => x.key !== r.key))}
        />
      ))}
    </ol>
  );
}
