'use client';

import type { Permission } from '@hmis/shared';
import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo, useState } from 'react';
import { FormStatus, TextField } from '@/components/form/text-field';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';
import { roleName } from './role-name';

type ModuleKey = Parameters<ReturnType<typeof useTranslations<'modules'>>>[0];

/**
 * Role → permission editor (FND-03, docs/03 §3). One role at a time, permissions grouped by
 * module. Restricted MTP keys are shown read-only (granted only through the `mtp_doctor` role).
 */
export function RoleMatrix() {
  const t = useTranslations('admin.roles');
  const tm = useTranslations('modules');
  const locale = useLocale();
  const errorText = useErrorText();
  const trpc = useTRPC();
  const qc = useQueryClient();
  const matrix = useQuery(trpc.admin.getRoleMatrix.queryOptions());
  const [roleId, setRoleId] = useState<string | null>(null);
  const listId = useId();
  const roles = matrix.data?.roles ?? [];
  const role = roles.find((r) => r.id === roleId) ?? roles[0];
  const invalidate = () => qc.invalidateQueries({ queryKey: trpc.admin.pathKey() });

  const grouped = useMemo(() => {
    const out = new Map<string, { key: Permission; restricted: boolean }[]>();
    for (const p of matrix.data?.permissions ?? []) {
      out.set(p.module, [...(out.get(p.module) ?? []), { key: p.key, restricted: p.restricted }]);
    }
    return [...out];
  }, [matrix.data]);

  if (matrix.isPending)
    return <div className="h-64 animate-pulse rounded-2xl bg-muted" aria-busy />;
  if (!role) return null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground">{t('usersWith')}</p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="space-y-4 lg:sticky lg:top-20">
          <nav
            aria-labelledby={listId}
            className="overflow-hidden rounded-2xl border bg-card shadow-card"
          >
            <h2 id={listId} className="border-b px-4 py-2.5 eyebrow">
              {t('allRoles')}
            </h2>
            <ul className="max-h-[60vh] divide-y overflow-y-auto">
              {roles.map((r) => {
                const on = r.id === role.id;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      aria-current={on || undefined}
                      onClick={() => setRoleId(r.id)}
                      className={cn(
                        'relative flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left outline-none hover:bg-muted/50 focus-visible:bg-accent/70',
                        on &&
                          'bg-accent/70 font-semibold text-accent-foreground before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary hover:bg-accent/70',
                        !r.isActive && 'text-muted-foreground',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{roleName(r, locale)}</span>
                      {!r.isSystem && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                          {t('custom')}
                        </span>
                      )}
                      {!r.isActive && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
                          {t('inactive')}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          <NewRole onCreated={(id) => void invalidate().then(() => setRoleId(id))} />
        </aside>
        <div className="min-w-0 space-y-6">
          <RoleDetails
            key={`${role.id}-${role.name}-${role.nameHi}-${role.isActive}`}
            role={role}
            isSystem={role.isSystem}
            onSaved={invalidate}
          />
          <PermissionEditor
            key={`${role.id}:${role.permissions.join(',')}`}
            roleId={role.id}
            initial={role.permissions}
            grouped={grouped}
            moduleLabel={(m) => tm(m as ModuleKey)}
            onSaved={invalidate}
            errorText={errorText}
          />
        </div>
      </div>
    </div>
  );
}

function PermissionEditor({
  roleId,
  initial,
  grouped,
  moduleLabel,
  onSaved,
  errorText,
}: {
  roleId: string;
  initial: Permission[];
  grouped: [string, { key: Permission; restricted: boolean }[]][];
  moduleLabel: (m: string) => string;
  onSaved: () => Promise<unknown>;
  errorText: (e: unknown) => string;
}) {
  const t = useTranslations('admin.roles');
  const trpc = useTRPC();
  const [selected, setSelected] = useState<Set<Permission>>(new Set(initial));
  const save = useMutation(
    trpc.admin.setRolePermissions.mutationOptions({ onSuccess: () => void onSaved() }),
  );
  const toggle = (k: Permission, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });
  const dirty = selected.size !== initial.length || initial.some((k) => !selected.has(k));
  const label = (k: Permission) =>
    (t as unknown as (key: string) => string)(`perm.${k.replace(/\./g, '_')}`);
  return (
    <section aria-labelledby="perm-title" className="space-y-4">
      <div className="space-y-1">
        <h2 id="perm-title" className="text-xl font-semibold tracking-tight">
          {t('permissions')}
        </h2>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Lock aria-hidden className="size-4 shrink-0" />
          {t('restrictedNote')}
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {grouped.map(([module, perms]) => {
          const count = perms.filter((p) => selected.has(p.key)).length;
          return (
            <fieldset
              key={module}
              className="overflow-hidden rounded-2xl border bg-card shadow-card"
            >
              <legend className="sr-only">{moduleLabel(module)}</legend>
              <div
                aria-hidden
                className="flex items-baseline justify-between gap-2 border-b bg-muted/40 px-4 py-2"
              >
                <span className="font-semibold">{moduleLabel(module)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('selected', { count, total: perms.length })}
                </span>
              </div>
              <div className="divide-y">
                {perms.map((p) => (
                  <label
                    key={p.key}
                    className={cn(
                      'flex min-h-11 items-start gap-3 px-4 py-2',
                      p.restricted
                        ? 'cursor-not-allowed bg-muted/30'
                        : 'cursor-pointer hover:bg-muted/40',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
                      checked={selected.has(p.key)}
                      disabled={p.restricted}
                      onChange={(e) => toggle(p.key, e.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block leading-snug">{label(p.key)}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{p.key}</span>
                    </span>
                    {p.restricted && (
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <Lock aria-hidden className="size-3.5" />
                        {t('restricted')}
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 shadow-overlay">
        <FormStatus
          error={save.error ? errorText(save.error) : null}
          success={save.isSuccess && !dirty ? t('saved') : null}
          className="empty:hidden"
        />
        {!save.error && !(save.isSuccess && !dirty) && (
          <p
            className={cn(
              'text-sm',
              dirty ? 'font-medium text-amber-800' : 'text-muted-foreground',
            )}
          >
            {dirty ? t('unsaved') : t('noChanges')}
          </p>
        )}
        <Button
          className="ml-auto"
          onClick={() => save.mutate({ roleId, permissions: [...selected] })}
          disabled={!dirty || save.isPending}
        >
          {t('save')}
        </Button>
      </div>
    </section>
  );
}

function RoleDetails({
  role,
  isSystem,
  onSaved,
}: {
  role: { id: string; name: string; nameHi: string | null; isActive: boolean };
  isSystem: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations('admin.roles');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const [name, setName] = useState(role.name);
  const [nameHi, setNameHi] = useState(role.nameHi ?? '');
  const [isActive, setActive] = useState(role.isActive);
  const save = useMutation(
    trpc.admin.updateRole.mutationOptions({ onSuccess: () => void onSaved() }),
  );
  return (
    <form
      className="grid gap-4 rounded-2xl border bg-card p-5 shadow-card sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ roleId: role.id, name, nameHi: nameHi.trim() || null, isActive });
      }}
    >
      <div className="flex items-center gap-2 sm:col-span-2">
        <h2 className="text-lg font-semibold tracking-tight">{role.name}</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-border ring-inset">
          {isSystem ? t('system') : t('custom')}
        </span>
      </div>
      <TextField label={t('name')} value={name} onChange={(e) => setName(e.target.value)} />
      <TextField label={t('nameHi')} value={nameHi} onChange={(e) => setNameHi(e.target.value)} />
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 accent-[var(--primary)]"
          checked={isActive}
          onChange={(e) => setActive(e.target.checked)}
        />
        {t('active')}
      </label>
      <div className="flex items-center justify-end gap-3">
        <FormStatus error={save.error ? errorText(save.error) : null} className="empty:hidden" />
        <Button type="submit" variant="outline" disabled={save.isPending}>
          {t('saveRole')}
        </Button>
      </div>
    </form>
  );
}

function NewRole({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useTranslations('admin.roles');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [nameHi, setNameHi] = useState('');
  const create = useMutation(
    trpc.admin.createRole.mutationOptions({
      onSuccess: ({ id }) => {
        setKey('');
        setName('');
        setNameHi('');
        onCreated(id);
      },
    }),
  );
  return (
    <section
      aria-labelledby="new-role"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-card"
    >
      <h2 id="new-role" className="font-semibold">
        {t('newRole')}
      </h2>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ key: key.trim(), name, nameHi: nameHi.trim() || null });
        }}
      >
        <TextField
          label={t('key')}
          value={key}
          autoCapitalize="none"
          onChange={(e) => setKey(e.target.value)}
        />
        <TextField label={t('name')} value={name} onChange={(e) => setName(e.target.value)} />
        <TextField label={t('nameHi')} value={nameHi} onChange={(e) => setNameHi(e.target.value)} />
        <div className="flex flex-col gap-2">
          <FormStatus
            error={create.error ? errorText(create.error) : null}
            className="empty:hidden"
          />
          <Button type="submit" variant="outline" disabled={create.isPending || !key || !name}>
            {t('create')}
          </Button>
        </div>
      </form>
    </section>
  );
}
