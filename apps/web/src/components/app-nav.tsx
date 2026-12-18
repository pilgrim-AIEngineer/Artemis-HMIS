'use client';

import { ROUTE_GROUP_DEFS, visibleGroups, type RouteGroup } from '@hmis/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@hmis/ui/components/dropdown-menu';
import { cn } from '@hmis/ui/lib/utils';
import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { fitNav } from '@/lib/fit-nav';
import { useSession } from './auth/session-provider';

export type NavLabels = Record<RouteGroup, { en: string; hi: string }>;

const ITEM =
  'relative flex min-h-11 shrink-0 pressable items-center gap-1 rounded-lg px-3 text-[0.9375rem] font-medium whitespace-nowrap text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-4 focus-visible:ring-ring/25';
const CURRENT = 'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground';
/**
 * Main menu: one link per role home the signed-in user may open (docs/01 §2, docs/05 §1.1). It is
 * filtered by permission for tidiness only; every page and procedure checks again on the server.
 * With `ui.bilingualLabels` the label reads `हिंदी / English` (docs/05 §1.8). The menu stays on one
 * line: links that do not fit move into "More", so a user with many work areas gets no second row.
 */
export function AppNav({ labels }: { labels: NavLabels }) {
  const t = useTranslations('nav');
  const locale = useLocale() as 'en' | 'hi';
  const pathname = usePathname();
  const { me } = useSession();
  const items = visibleGroups(me.permissions).map((g) => {
    const href = ROUTE_GROUP_DEFS[g].href;
    const l = labels[g];
    return {
      g,
      href,
      label: me.bilingualLabels ? `${l.hi} / ${l.en}` : l[locale],
      current: pathname === href || pathname.startsWith(`${href}/`),
    };
  });
  const currentIndex = items.findIndex((i) => i.current);
  const navRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLUListElement>(null);
  // Until measured (server render, first paint) every link is shown and the overflow is clipped.
  const [shown, setShown] = useState<number[] | null>(null);
  const sig = items.map((i) => i.label).join('|');

  useLayoutEffect(() => {
    const nav = navRef.current;
    const measure = measureRef.current;
    if (!nav || !measure) return;
    const calc = () => {
      const cells = [...measure.children] as HTMLElement[];
      const widths = cells.slice(0, -1).map((c) => c.getBoundingClientRect().width);
      const more = cells.at(-1)!.getBoundingClientRect().width;
      const next = fitNav(widths, more, nav.clientWidth, currentIndex);
      setShown((prev) => (prev && prev.join() === next.join() ? prev : next));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [sig, currentIndex]);

  if (items.length === 0) return null;
  const visible = shown ? items.filter((_, i) => shown.includes(i)) : items;
  const overflow = shown ? items.filter((_, i) => !shown.includes(i)) : [];

  return (
    <nav
      ref={navRef}
      aria-label={t('label')}
      className={cn(
        'relative order-last w-full min-w-0 lg:order-none lg:w-auto lg:flex-1',
        !shown && 'overflow-hidden',
      )}
    >
      <ul className="flex flex-nowrap items-center gap-1">
        {visible.map((i) => (
          <li key={i.g} className="shrink-0">
            <Link
              href={i.href}
              aria-current={i.current ? 'page' : undefined}
              className={cn(ITEM, i.current && CURRENT)}
            >
              {i.label}
            </Link>
          </li>
        ))}
        {overflow.length > 0 && (
          <li className="shrink-0">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger className={cn(ITEM, 'data-[state=open]:bg-muted')}>
                {t('more')}
                <ChevronDown aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {overflow.map((i) => (
                  <DropdownMenuItem key={i.g} asChild>
                    <Link href={i.href}>{i.label}</Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        )}
      </ul>
      {/* Hidden copy used only to measure each link (and "More") at its natural width. It sits in a
          zero-size clipped box so it can never widen the page. */}
      <div
        aria-hidden
        inert
        className="pointer-events-none invisible absolute h-0 w-0 overflow-hidden"
      >
        <ul ref={measureRef} className="flex w-max flex-nowrap gap-1">
          {items.map((i) => (
            <li key={i.g} className={cn(ITEM, i.current && CURRENT)}>
              {i.label}
            </li>
          ))}
          <li className={ITEM}>
            {t('more')}
            <ChevronDown className="size-4" />
          </li>
        </ul>
      </div>
    </nav>
  );
}
