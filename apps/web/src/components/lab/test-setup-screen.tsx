'use client';

import { formatDateTime, labTestSetupSaveSchema } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { Checkbox } from '@hmis/ui/components/select';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CircleAlert, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { Field, ParameterCard } from './parameter-card';
import {
  draftToInput,
  emptyParam,
  issuesByPath,
  paramsWithIssues,
  sameSetup,
  setupToDraft,
  type ParamDraft,
  type SetupDraft,
} from './setup-draft';

type Filter = 'all' | 'unchecked' | 'noRanges';

/** Common sample types and tubes, offered as suggestions only (any text is accepted). */
const SAMPLE_TYPES = ['Blood', 'Serum', 'Plasma', 'Urine', 'Stool', 'Swab'];
const CONTAINERS = [
  'EDTA',
  'Plain / SST',
  'Fluoride',
  'Citrate',
  'Urine container',
  'Stool container',
  'Swab',
];

/**
 * Lab test setup (LAB-01, docs/16 §1): the list of tests with how far each one's setup has got,
 * and the selected test's sample details, result lines, units, normal ranges and critical limits.
 * The pathologist marks a test checked when it is right; any later change clears that.
 */
export function TestSetupScreen({ canCheck }: { canCheck: boolean }) {
  const t = useTranslations('lab.setup');
  const tDept = useTranslations('admin.masters.enums.labDepartment');
  const trpc = useTRPC();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const list = useQuery(trpc.labSetup.list.queryOptions());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  const tests = list.data ?? [];
  const selectedId = params.get('test') ?? tests[0]?.id ?? null;
  const open = (id: string) => router.replace(`${pathname}?test=${id}`, { scroll: false });
  const select = (id: string) => {
    if (id === selectedId) return;
    if (dirty) setPending(id);
    else open(id);
  };

  const counts = {
    all: tests.length,
    unchecked: tests.filter((x) => !x.checkedAt).length,
    noRanges: tests.filter((x) => x.missingRangeCount > 0).length,
  };
  const q = query.trim().toLowerCase();
  const shown = tests.filter(
    (x) =>
      (filter === 'all' ||
        (filter === 'unchecked' && !x.checkedAt) ||
        (filter === 'noRanges' && x.missingRangeCount > 0)) &&
      (!q || x.name.toLowerCase().includes(q) || x.code.toLowerCase().includes(q)),
  );
  const groups = new Map<string, typeof shown>();
  for (const x of shown) groups.set(x.department, [...(groups.get(x.department) ?? []), x]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('title')}
          </h1>
          <p className="max-w-3xl text-muted-foreground">{t('hint')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {counts.all > 0 && (
            <p className="text-sm text-muted-foreground" data-testid="lab-setup-progress">
              {t('progress', { checked: counts.all - counts.unchecked, total: counts.all })}
            </p>
          )}
          <Button asChild variant="outline">
            <Link href="/lab/panels">{t('panelsLink')}</Link>
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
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
          <div className="flex rounded-lg bg-muted p-0.5 ring-1 ring-border ring-inset">
            {(['all', 'unchecked', 'noRanges'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={cn(
                  'min-h-10 flex-1 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors',
                  filter === f && 'bg-card text-foreground shadow-card',
                )}
              >
                {t(`filter.${f}`)} <span className="tabular-nums">{counts[f]}</span>
              </button>
            ))}
          </div>
          <nav
            aria-label={t('listLabel')}
            data-testid="lab-test-list"
            className="max-h-[calc(100dvh-16rem)] overflow-y-auto rounded-2xl border bg-card shadow-card"
          >
            {list.isLoading && <p className="p-4 text-muted-foreground">{t('loading')}</p>}
            {!list.isLoading && shown.length === 0 && (
              <p className="p-4 text-muted-foreground">{t('noMatch')}</p>
            )}
            {[...groups].map(([dept, rows]) => (
              <div key={dept}>
                <p className="sticky top-0 z-[1] border-b bg-card/95 px-4 pt-3 pb-1.5 eyebrow backdrop-blur">
                  {tDept(dept as never)}
                </p>
                <ul>
                  {rows.map((x) => {
                    const active = x.id === selectedId;
                    return (
                      <li key={x.id}>
                        <button
                          type="button"
                          onClick={() => select(x.id)}
                          aria-current={active || undefined}
                          className={cn(
                            'relative flex min-h-12 w-full items-center justify-between gap-2 border-b px-4 py-2 text-left last:border-b-0 hover:bg-accent/40',
                            active &&
                              'bg-accent/70 before:absolute before:inset-y-1 before:left-0 before:w-[3px] before:rounded-full before:bg-primary',
                          )}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{x.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {x.code}
                              {x.parameterCount > 1 &&
                                ` · ${t('lineCount', { count: x.parameterCount })}`}
                            </span>
                          </span>
                          <StatusDot checked={!!x.checkedAt} missing={x.missingRangeCount} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <section aria-live="polite">
          {selectedId ? (
            <TestEditor
              key={selectedId}
              testId={selectedId}
              canCheck={canCheck}
              onDirty={setDirty}
              pendingName={pending ? (tests.find((x) => x.id === pending)?.name ?? '') : null}
              onSwitch={(discard) => {
                if (discard && pending) {
                  setDirty(false);
                  open(pending);
                }
                setPending(null);
              }}
            />
          ) : (
            !list.isLoading && (
              <p className="rounded-2xl border bg-card p-6 text-muted-foreground shadow-card">
                {t('empty')}
              </p>
            )
          )}
        </section>
      </div>
    </div>
  );
}

function StatusDot({ checked, missing }: { checked: boolean; missing: number }) {
  const t = useTranslations('lab.setup');
  if (checked)
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-700">
        <BadgeCheck aria-hidden className="size-4" />
        <span className="sr-only sm:not-sr-only">{t('status.checkedShort')}</span>
      </span>
    );
  if (missing > 0)
    return (
      <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-600/25 ring-inset">
        {t('status.noRangesShort', { count: missing })}
      </span>
    );
  return (
    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground ring-1 ring-border ring-inset">
      {t('status.uncheckedShort')}
    </span>
  );
}

function TestEditor({
  testId,
  canCheck,
  onDirty,
  pendingName,
  onSwitch,
}: {
  testId: string;
  canCheck: boolean;
  onDirty: (dirty: boolean) => void;
  pendingName: string | null;
  onSwitch: (discard: boolean) => void;
}) {
  const t = useTranslations('lab.setup');
  const tDept = useTranslations('admin.masters.enums.labDepartment');
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const setup = useQuery(trpc.labSetup.get.queryOptions({ testId }));
  const [base, setBase] = useState<SetupDraft | null>(null);
  const [draft, setDraft] = useState<SetupDraft | null>(null);
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);

  const view = setup.data;
  // Start a fresh draft whenever the stored setup changes (first load, after a save or check).
  const [synced, setSynced] = useState<typeof view>(undefined);
  if (view && view !== synced) {
    const d = setupToDraft(view);
    setSynced(view);
    setBase(d);
    setDraft(d);
    setErrors(new Map());
    if (!synced)
      setOpenKeys(d.parameters.length === 1 ? new Set([d.parameters[0]!.key]) : new Set());
    else {
      // After a save the rows get new keys; keep the same lines open, by position.
      const openAt = (draft?.parameters ?? []).flatMap((p, i) => (openKeys.has(p.key) ? [i] : []));
      setOpenKeys(new Set(openAt.flatMap((i) => (d.parameters[i] ? [d.parameters[i].key] : []))));
    }
  }

  const dirty = !!draft && !!base && !sameSetup(testId, draft, base);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const refresh = (next: typeof view) => {
    if (next) queryClient.setQueryData(trpc.labSetup.get.queryKey({ testId }), next);
    void queryClient.invalidateQueries({ queryKey: trpc.labSetup.list.queryKey() });
  };
  const save = useMutation(
    trpc.labSetup.save.mutationOptions({
      onSuccess: (res) => {
        setNotice(res.changed ? t('saved') : t('noChanges'));
        refresh(res.setup);
      },
    }),
  );
  const check = useMutation(
    trpc.labSetup.markChecked.mutationOptions({
      onSuccess: (res) => {
        setNotice(t('checkedDone'));
        refresh(res);
      },
    }),
  );

  const codes = useMemo(
    () => (draft?.parameters ?? []).map((p) => p.code.trim().toUpperCase()).filter(Boolean),
    [draft],
  );
  const sections = useMemo(
    () => [...new Set((draft?.parameters ?? []).map((p) => p.section.trim()).filter(Boolean))],
    [draft],
  );

  if (setup.isLoading || !view || !draft) {
    return (
      <p className="rounded-2xl border bg-card p-6 text-muted-foreground shadow-card">
        {setup.error ? errorText(setup.error) : t('loading')}
      </p>
    );
  }

  const set = (patch: Partial<SetupDraft>) => {
    setNotice(null);
    setDraft((d) => (d ? { ...d, ...patch } : d));
  };
  const setParam = (i: number, p: ParamDraft) =>
    set({ parameters: draft.parameters.map((x, j) => (j === i ? p : x)) });
  const move = (i: number, by: -1 | 1) => {
    const ps = [...draft.parameters];
    const [x] = ps.splice(i, 1);
    ps.splice(i + by, 0, x!);
    set({ parameters: ps });
  };
  const toggle = (key: string) =>
    setOpenKeys((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const err = (path: string) => errors.get(path);

  const submit = () => {
    const parsed = labTestSetupSaveSchema.safeParse(draftToInput(testId, view.version, draft));
    if (!parsed.success) {
      const map = issuesByPath(parsed.error.issues);
      setErrors(map);
      const bad = paramsWithIssues(map);
      setOpenKeys((s) => new Set([...s, ...[...bad].map((i) => draft.parameters[i]!.key)]));
      setNotice(null);
      return;
    }
    setErrors(new Map());
    save.mutate(parsed.data);
  };
  const discard = () => {
    setDraft(base);
    setErrors(new Map());
    setNotice(null);
  };

  const missing = draft.parameters.filter(
    (p) => (p.resultType === 'numeric' || p.resultType === 'formula') && p.ranges.length === 0,
  ).length;
  const mutationError = save.error ?? check.error;

  return (
    <div className="space-y-5" data-testid="lab-test-editor">
      <div className="rounded-2xl border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p className="eyebrow">
              {tDept(view.department as never)} · {view.code}
            </p>
            <h2 className="text-2xl font-semibold tracking-tight">{view.name}</h2>
            {view.checkedAt ? (
              <p
                className="flex items-center gap-1.5 text-sm font-medium text-emerald-700"
                data-testid="lab-checked"
              >
                <BadgeCheck aria-hidden className="size-4" />
                {t('checkedBy', {
                  name: view.checkedByName ?? '—',
                  when: formatDateTime(new Date(view.checkedAt)),
                })}
              </p>
            ) : (
              <p
                className="flex items-center gap-1.5 text-sm text-amber-800"
                data-testid="lab-unchecked"
              >
                <CircleAlert aria-hidden className="size-4" />
                {t('notChecked')}
              </p>
            )}
          </div>
          {canCheck && !view.checkedAt && (
            <div className="space-y-1 text-right">
              <Button
                variant="outline"
                disabled={dirty || check.isPending}
                onClick={() => check.mutate({ testId, expectedUpdatedAt: view.version })}
              >
                <BadgeCheck aria-hidden className="size-4" />
                {t('markChecked')}
              </Button>
              <p className="text-xs text-muted-foreground">
                {dirty
                  ? t('markCheckedSaveFirst')
                  : missing > 0
                    ? t('markCheckedMissing', { count: missing })
                    : t('markCheckedHint')}
              </p>
            </div>
          )}
        </div>

        <div className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-2 xl:grid-cols-4">
          <Field label={t('sampleType')}>
            {(id) => (
              <>
                <Input
                  id={id}
                  list="lab-sample-types"
                  value={draft.sampleType}
                  onChange={(e) => set({ sampleType: e.target.value })}
                />
                <datalist id="lab-sample-types">
                  {SAMPLE_TYPES.map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label={t('container')}>
            {(id) => (
              <>
                <Input
                  id={id}
                  list="lab-containers"
                  value={draft.container}
                  onChange={(e) => set({ container: e.target.value })}
                />
                <datalist id="lab-containers">
                  {CONTAINERS.map((x) => (
                    <option key={x} value={x} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label={t('method')} error={err('method')}>
            {(id) => (
              <Input
                id={id}
                value={draft.method}
                onChange={(e) => set({ method: e.target.value })}
              />
            )}
          </Field>
          <Field label={t('tatHours')} error={err('tatHours')}>
            {(id) => (
              <Input
                id={id}
                inputMode="numeric"
                value={draft.tatHours}
                onChange={(e) => set({ tatHours: e.target.value })}
              />
            )}
          </Field>
          <label className="flex min-h-11 items-center gap-3 sm:col-span-2">
            <Checkbox
              checked={draft.isOutsourced}
              onChange={(e) => set({ isOutsourced: e.target.checked })}
            />
            <span className="font-medium">{t('outsourced')}</span>
          </label>
          {draft.isOutsourced && (
            <Field label={t('outsourceLab')} className="sm:col-span-2" error={err('outsourceLab')}>
              {(id) => (
                <Input
                  id={id}
                  value={draft.outsourceLab}
                  onChange={(e) => set({ outsourceLab: e.target.value })}
                />
              )}
            </Field>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold">{t('lines')}</h3>
            <p className="text-sm text-muted-foreground">{t('linesHint')}</p>
          </div>
          {draft.parameters.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setOpenKeys(
                  openKeys.size === draft.parameters.length
                    ? new Set()
                    : new Set(draft.parameters.map((p) => p.key)),
                )
              }
            >
              {openKeys.size === draft.parameters.length ? t('collapseAll') : t('expandAll')}
            </Button>
          )}
        </div>
        {err('parameters') && <FormStatus error={t('needOneLine')} className="empty:hidden" />}
        <ol className="space-y-2" data-testid="lab-lines">
          {draft.parameters.map((p, i) => (
            <ParameterCard
              key={p.key}
              index={i}
              count={draft.parameters.length}
              param={p}
              open={openKeys.has(p.key)}
              onToggle={() => toggle(p.key)}
              onChange={(next) => setParam(i, next)}
              onMove={(by) => move(i, by)}
              onRemove={() => set({ parameters: draft.parameters.filter((_, j) => j !== i) })}
              errors={errors}
              codes={codes}
              sections={sections}
            />
          ))}
        </ol>
        <Button
          variant="outline"
          onClick={() => {
            const p = emptyParam(
              draft.parameters.length === 0
                ? view.code.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase()
                : '',
              draft.parameters.length === 0 ? view.name : '',
            );
            set({ parameters: [...draft.parameters, p] });
            setOpenKeys((s) => new Set([...s, p.key]));
          }}
        >
          <Plus aria-hidden className="size-4" />
          {t('addLine')}
        </Button>
      </div>

      {(dirty || pendingName !== null || errors.size > 0 || !!notice || !!mutationError) && (
        <div
          className={cn(
            'sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 shadow-overlay',
            pendingName !== null && 'ring-2 ring-amber-500/60',
          )}
          data-testid="lab-save-bar"
        >
          {pendingName !== null ? (
            <p className="text-sm font-medium text-amber-800">
              {t('switchPrompt', { name: pendingName })}
            </p>
          ) : mutationError ? (
            <FormStatus error={errorText(mutationError)} className="empty:hidden" />
          ) : errors.size > 0 ? (
            <FormStatus error={t('fixErrors')} className="empty:hidden" />
          ) : notice && !dirty ? (
            <FormStatus success={notice} className="empty:hidden" />
          ) : (
            <p
              className={cn(
                'text-sm',
                dirty ? 'font-medium text-amber-800' : 'text-muted-foreground',
              )}
            >
              {dirty ? (view.checkedAt ? t('unsavedClearsCheck') : t('unsaved')) : t('noChanges')}
            </p>
          )}
          <div className="ml-auto flex gap-2">
            {pendingName !== null ? (
              <>
                <Button variant="ghost" onClick={() => onSwitch(false)}>
                  {t('stay')}
                </Button>
                <Button variant="outline" onClick={() => onSwitch(true)}>
                  {t('discardAndOpen')}
                </Button>
              </>
            ) : (
              <>
                {dirty && (
                  <Button variant="ghost" onClick={discard}>
                    {t('discard')}
                  </Button>
                )}
                <Button onClick={submit} disabled={!dirty || save.isPending}>
                  {t('save')}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
