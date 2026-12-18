'use client';

import { Button } from '@hmis/ui/components/button';
import { Globe, Lock, Monitor, UserRoundCog } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useSession } from './auth/session-provider';
import { AppNav, type NavLabels } from './app-nav';
import { LocaleSwitcher } from './locale-switcher';

/** `Sunita Verma` → `SV`: the user's monogram in the header. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/**
 * Top bar of every signed-in screen: the product mark, the menu, the language, who is signed in
 * on which workstation, Lock and the always-visible Switch user (FND-02, FND-06).
 */
export function AppHeader({ navLabels }: { navLabels: NavLabels }) {
  const t = useTranslations('auth.header');
  const tApp = useTranslations('app');
  const { me, lock, switchUser } = useSession();
  return (
    <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur supports-[backdrop-filter]:bg-card/75 print:hidden">
      <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2 sm:px-6 lg:flex-nowrap lg:px-8">
        <Link
          href="/"
          aria-label={t('home')}
          className="flex min-h-11 shrink-0 pressable items-center gap-2.5 rounded-lg pr-1 outline-none focus-visible:ring-4 focus-visible:ring-ring/25"
        >
          <span
            aria-hidden
            className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-primary to-[oklch(0.42_0.2_272)] text-sm font-bold text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(15_23_42/0.25)]"
          >
            {tApp('name').slice(0, 1)}
          </span>
          <span className="text-[1.0625rem] font-semibold tracking-tight">{tApp('name')}</span>
        </Link>

        <AppNav labels={navLabels} />

        <div className="ml-auto flex flex-wrap items-center gap-2 lg:shrink-0">
          <LocaleSwitcher signedIn />
          <span aria-hidden className="mx-1 hidden h-6 w-px bg-border sm:block" />
          <Link
            href="/account"
            aria-label={t('account')}
            title={t('account')}
            className="flex min-h-11 pressable items-center gap-2.5 rounded-lg px-2 outline-none hover:bg-muted focus-visible:ring-4 focus-visible:ring-ring/25"
          >
            <span
              aria-hidden
              className="grid size-8 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
            >
              {initialsOf(me.fullName)}
            </span>
            <span className="flex min-w-0 flex-col leading-tight">
              <span
                className="max-w-40 truncate text-sm font-semibold sm:max-w-48"
                data-testid="current-user"
              >
                {me.fullName}
              </span>
              <span className="hidden items-center gap-1 text-xs text-muted-foreground md:flex">
                {me.isRemote ? (
                  <Globe aria-hidden className="size-3" />
                ) : (
                  <Monitor aria-hidden className="size-3" />
                )}
                {me.isRemote
                  ? t('remote')
                  : me.workstationName
                    ? t('workstation', { name: me.workstationName })
                    : t('notPaired')}
              </span>
            </span>
          </Link>
          <Button variant="ghost" onClick={lock} title={t('lock')} className="px-3 2xl:px-4">
            <Lock aria-hidden />
            <span className="sr-only 2xl:not-sr-only">{t('lock')}</span>
          </Button>
          <Button variant="outline" onClick={switchUser}>
            <UserRoundCog aria-hidden />
            {t('switchUser')}
          </Button>
        </div>
      </div>
    </header>
  );
}
