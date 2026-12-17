'use client';

import { labPanelSaveSchema } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { Input } from '@hmis/ui/components/input';
import { Select } from '@hmis/ui/components/select';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/components/form/text-field';
import { useErrorText, useFieldError } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { Field } from './parameter-card';
import { issuesByPath } from './setup-draft';

interface PanelDraft {
  id: string | null;
  code: string;
  name: string;
  serviceId: string;
  testIds: string[];
}

/**
 * Lab panels (LAB-01, docs/16 §1): bundles of orderable tests such as the ANC profile, printed as
 * grouped sections. A panel may be priced as one billing service; otherwise each test is charged.
 * Panels are taken out of use with a reason, never deleted (AGENTS.md rule 4).
 */
export function PanelManager() {
  const t = useTranslations('lab.panels');
  const trpc = useTRPC();
  const panels = useQuery(trpc.labSetup.panels.queryOptions());
  const tests = useQuery(trpc.labSetup.list.queryOptions());
  const [editing, setEditing] = useState<PanelDraft | null>(null);
  const testName = new Map((tests.data ?? []).map((x) => [x.id, x.name]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
            {t('title')}
          </h1>
          <p className="max-w-3xl text-muted-foreground">{t('hint')}</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href="/lab/tests">{t('testsLink')}</Link>
          </Button>
          {!editing && (
            <Button
              onClick={() =>
                setEditing({ id: null, code: '', name: '', serviceId: '', testIds: [] })
              }
            >
              <Plus aria-hidden className="size-4" />
              {t('new')}
            </Button>
          )}
        </div>
      </div>

      {editing && editing.id === null && (
        <PanelEditor draft={editing} onClose={() => setEditing(null)} />
      )}

      {panels.isLoading && <p className="text-muted-foreground">{t('loading')}</p>}
      {!panels.isLoading && (panels.data ?? []).length === 0 && !editing && (
        <p className="rounded-2xl border bg-card p-6 text-muted-foreground shadow-card">
          {t('empty')}
        </p>
      )}
      <ul className="grid gap-3 xl:grid-cols-2" data-testid="lab-panel-list">
        {(panels.data ?? []).map((p) =>
          editing?.id === p.id ? (
            <li key={p.id} className="xl:col-span-2">
              <PanelEditor draft={editing} onClose={() => setEditing(null)} />
            </li>
          ) : (
            <li
              key={p.id}
              className="flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-card"
              data-testid="lab-panel"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="eyebrow">{p.code}</p>
                  <h2 className="text-lg font-semibold">{p.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {p.serviceName ? t('pricedAs', { name: p.serviceName }) : t('pricedPerTest')}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!!editing}
                  onClick={() =>
                    setEditing({
                      id: p.id,
                      code: p.code,
                      name: p.name,
                      serviceId: p.serviceId ?? '',
                      testIds: p.tests.map((x) => x.id),
                    })
                  }
                >
                  <Pencil aria-hidden className="size-4" />
                  {t('edit')}
                </Button>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {p.tests.map((x) => (
                  <li
                    key={x.id}
                    className="rounded-full bg-muted px-2.5 py-1 text-sm ring-1 ring-border ring-inset"
                  >
                    {testName.get(x.id) ?? x.name}
                  </li>
                ))}
              </ul>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function PanelEditor({ draft: initial, onClose }: { draft: PanelDraft; onClose: () => void }) {
  const t = useTranslations('lab.panels');
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const fieldError = useFieldError();
  const tests = useQuery(trpc.labSetup.list.queryOptions());
  const services = useQuery(trpc.labSetup.panelServices.queryOptions());
  const [d, setD] = useState(initial);
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [adding, setAdding] = useState('');
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState('');
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.labSetup.panels.queryKey() });
    onClose();
  };
  const save = useMutation(trpc.labSetup.savePanel.mutationOptions({ onSuccess: done }));
  const cancel = useMutation(trpc.labSetup.cancelPanel.mutationOptions({ onSuccess: done }));
  const byId = new Map((tests.data ?? []).map((x) => [x.id, x]));
  const available = (tests.data ?? []).filter((x) => !d.testIds.includes(x.id));
  const move = (i: number, by: -1 | 1) => {
    const ids = [...d.testIds];
    const [x] = ids.splice(i, 1);
    ids.splice(i + by, 0, x!);
    setD({ ...d, testIds: ids });
  };
  const submit = () => {
    const parsed = labPanelSaveSchema.safeParse({ ...d, serviceId: d.serviceId || null });
    if (!parsed.success) {
      setErrors(issuesByPath(parsed.error.issues));
      return;
    }
    setErrors(new Map());
    save.mutate(parsed.data);
  };

  return (
    <div
      className="space-y-5 rounded-2xl border bg-card p-5 shadow-raised"
      data-testid="lab-panel-editor"
    >
      <h2 className="text-lg font-semibold">{d.id ? t('editTitle') : t('newTitle')}</h2>
      <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
        <Field label={t('code')} error={errors.get('code')}>
          {(id) => (
            <Input
              id={id}
              className="font-mono uppercase"
              value={d.code}
              onChange={(e) => setD({ ...d, code: e.target.value.toUpperCase() })}
            />
          )}
        </Field>
        <Field label={t('name')} error={errors.get('name')}>
          {(id) => (
            <Input id={id} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
          )}
        </Field>
        <Field label={t('price')}>
          {(id) => (
            <Select
              id={id}
              value={d.serviceId}
              onChange={(e) => setD({ ...d, serviceId: e.target.value })}
            >
              <option value="">{t('pricedPerTest')}</option>
              {(services.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <div className="space-y-2">
        <p className="font-medium">{t('tests')}</p>
        <ol className="divide-y rounded-xl ring-1 ring-border ring-inset">
          {d.testIds.length === 0 && (
            <li className="px-3 py-3 text-muted-foreground">{t('noTests')}</li>
          )}
          {d.testIds.map((id, i) => (
            <li key={id} className="flex min-h-12 items-center justify-between gap-2 px-3">
              <span>
                <span className="text-muted-foreground tabular-nums">{i + 1}.</span>{' '}
                {byId.get(id)?.name ?? '…'}
              </span>
              <span className="flex">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('moveUp')}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp aria-hidden className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('moveDown')}
                  disabled={i === d.testIds.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown aria-hidden className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('removeTest')}
                  onClick={() => setD({ ...d, testIds: d.testIds.filter((x) => x !== id) })}
                >
                  <X aria-hidden className="size-4" />
                </Button>
              </span>
            </li>
          ))}
        </ol>
        {errors.get('testIds') && (
          <p className="text-sm font-medium text-destructive">
            {fieldError(errors.get('testIds'))}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label={t('addTest')}
            className="max-w-80"
            value={adding}
            onChange={(e) => {
              const v = e.target.value;
              if (v) setD({ ...d, testIds: [...d.testIds, v] });
              setAdding('');
            }}
          >
            <option value="">{t('addTest')}</option>
            {available.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {removing && d.id && (
        <div className="space-y-2 rounded-xl bg-rose-50/60 p-4 ring-1 ring-rose-600/20 ring-inset">
          <Field label={t('removeReason')} error={cancel.error ? undefined : undefined}>
            {(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setRemoving(false)}>
              {t('keep')}
            </Button>
            <Button
              variant="outline"
              className="text-destructive"
              disabled={reason.trim().length < 3 || cancel.isPending}
              onClick={() => cancel.mutate({ id: d.id!, reason: reason.trim() })}
            >
              {t('removeConfirm')}
            </Button>
          </div>
        </div>
      )}

      <div className={cn('flex flex-wrap items-center gap-2 border-t pt-4')}>
        <FormStatus
          error={save.error ? errorText(save.error) : cancel.error ? errorText(cancel.error) : null}
          className="empty:hidden"
        />
        {d.id && !removing && (
          <Button variant="ghost" className="text-destructive" onClick={() => setRemoving(true)}>
            {t('remove')}
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('close')}
          </Button>
          <Button onClick={submit} disabled={save.isPending}>
            {t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
