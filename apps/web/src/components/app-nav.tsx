'use client';

import { ROUTE_GROUP_DEFS, visibleGroups, type RouteGroup } from '@hmis/shared';
import { cn } from '@hmis/ui/lib/utils';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from './auth/session-provider';

export type NavLabels = Record<RouteGroup, { en: string; hi: string }>;

/**
 * Main menu: one link per role home the signed-in user may open (docs/01 §2, docs/05 §1.1). It is
 * filtered by permission for tidiness only; every page and procedure checks again on the server.
 * With `ui.bilingualLabels` the label reads `हिंदी / English` (docs/05 §1.8).
 */
export function AppNav({ labels }: { labels: NavLabels }) {
  const t = useTranslations('nav');
  const locale = useLocale() as 'en' | 'hi';
  const pathname = usePathname();
  const { me } = useSession();
  const groups = visibleGroups(me.permissions);
  if (groups.length === 0) return null;
  return (
    <nav aria-label={t('label')} className="order-last w-full lg:order-none lg:w-auto">
      <ul className="-mb-2 flex flex-wrap gap-1 lg:mb-0">
        {groups.map((g) => {
          const href = ROUTE_GROUP_DEFS[g].href;
          const current = pathname === href || pathname.startsWith(`${href}/`);
          const l = labels[g];
          return (
            <li key={g}>
              <Link
                href={href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'relative flex min-h-11 pressable items-center rounded-lg px-3 text-[0.9375rem] font-medium text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-4 focus-visible:ring-ring/25',
                  current &&
                    'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                {me.bilingualLabels ? `${l.hi} / ${l.en}` : l[locale]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
