'use client';

import { Button } from '@hmis/ui/components/button';
import { cn } from '@hmis/ui/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, LoaderCircle, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useTRPC } from '@/trpc/client';

type State = 'ok' | 'down' | 'pending';

function StatusRow({ label, state, text }: { label: string; state: State; text: string }) {
  const Icon = state === 'ok' ? CircleCheck : state === 'down' ? CircleX : LoaderCircle;
  return (
    <div className="flex items-center gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        data-state={state}
        className={cn(
          'flex items-center gap-1.5 font-medium',
          state === 'ok' && 'text-money',
          state === 'down' && 'text-destructive',
        )}
      >
        <Icon aria-hidden className={cn('size-4', state === 'pending' && 'animate-spin')} />
        {text}
      </dd>
    </div>
  );
}

export function StatusPanel() {
  const t = useTranslations('status');
  const trpc = useTRPC();
  const health = useQuery(trpc.health.check.queryOptions(undefined, { refetchInterval: 30_000 }));

  const server: State = health.isPending ? 'pending' : health.isError ? 'down' : 'ok';
  const db: State = health.isPending ? 'pending' : health.data?.checks.db.ok ? 'ok' : 'down';
  const label = (s: State, ok: 'running' | 'connected') =>
    s === 'pending' ? t('checking') : s === 'ok' ? t(ok) : t('unreachable');

  return (
    <section
      aria-labelledby="status-title"
      className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border bg-card px-5 py-3 text-card-foreground shadow-card"
    >
      <h2 id="status-title" className="eyebrow">
        {t('title')}
      </h2>
      <dl className="flex flex-1 flex-wrap items-center gap-x-8 gap-y-2" aria-live="polite">
        <StatusRow label={t('server')} state={server} text={label(server, 'running')} />
        <StatusRow label={t('database')} state={db} text={label(db, 'connected')} />
        <div className="flex items-center gap-2">
          <dt className="text-muted-foreground">{t('version')}</dt>
          <dd className="font-mono text-sm">{health.data?.version ?? '—'}</dd>
        </div>
      </dl>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void health.refetch()}
        disabled={health.isFetching}
      >
        <RefreshCw aria-hidden className={cn(health.isFetching && 'animate-spin')} />
        {t('refresh')}
      </Button>
    </section>
  );
}
