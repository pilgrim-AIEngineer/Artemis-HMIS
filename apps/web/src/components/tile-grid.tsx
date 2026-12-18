import type { LucideIcon } from 'lucide-react';
import {
  Building2,
  Database,
  ClipboardList,
  FlaskConical,
  HandCoins,
  HeartPulse,
  Monitor,
  Tv,
  Pill,
  Printer,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  Stethoscope,
  UserCog,
  UserRoundPlus,
  Users,
  ChartColumn,
  FileUp,
  ChevronRight,
} from 'lucide-react';
import Link from 'next/link';
import type { Permission, RouteGroup } from '@hmis/shared';

export interface Tile {
  href: string;
  title: string;
  hint: string;
  icon: LucideIcon;
}

export const GROUP_ICONS: Record<RouteGroup, LucideIcon> = {
  reception: UserRoundPlus,
  assistant: ClipboardList,
  billing: HandCoins,
  doctor: Stethoscope,
  nursing: HeartPulse,
  pharmacy: Pill,
  lab: FlaskConical,
  usg: ScanLine,
  reports: ChartColumn,
  admin: SlidersHorizontal,
};

export interface AdminTileDef {
  href: string;
  key:
    | 'users'
    | 'roles'
    | 'workstations'
    | 'facility'
    | 'settings'
    | 'print'
    | 'masters'
    | 'import'
    | 'display';
  icon: LucideIcon;
  /** Visible to a user holding any of these. */
  permission: Permission | readonly Permission[];
}

/** Administration screens (docs/05 §1.1: big tiles, not menus). */
export const ADMIN_TILES: AdminTileDef[] = [
  { href: '/admin/users', key: 'users', icon: Users, permission: 'admin.users.manage' },
  { href: '/admin/roles', key: 'roles', icon: ShieldCheck, permission: 'admin.roles.manage' },
  {
    href: '/admin/facility',
    key: 'facility',
    icon: Building2,
    permission: 'admin.settings.manage',
  },
  {
    href: '/admin/settings',
    key: 'settings',
    icon: SlidersHorizontal,
    permission: 'admin.settings.manage',
  },
  { href: '/admin/print', key: 'print', icon: Printer, permission: 'admin.settings.manage' },
  {
    href: '/admin/masters',
    key: 'masters',
    icon: Database,
    permission: ['admin.masters.manage', 'admin.tariff.manage'],
  },
  { href: '/admin/import', key: 'import', icon: FileUp, permission: 'admin.import.run' },
  { href: '/admin/display', key: 'display', icon: Tv, permission: 'queue.display.manage' },
  {
    href: '/admin/workstations',
    key: 'workstations',
    icon: Monitor,
    permission: 'admin.settings.manage',
  },
];

export const ACCOUNT_ICON = UserCog;

export function TileGrid({ tiles }: { tiles: Tile[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map(({ href, title, hint, icon: Icon }) => (
        <li key={href}>
          <Link
            href={href}
            className="group flex h-full min-h-24 pressable items-start gap-4 rounded-xl border bg-card p-5 shadow-card outline-none hover:border-primary/35 hover:shadow-raised focus-visible:ring-4 focus-visible:ring-ring/25"
          >
            <span
              aria-hidden
              className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/8 text-primary ring-1 ring-primary/15 ring-inset"
            >
              <Icon className="size-[1.375rem]" />
            </span>
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-lg font-semibold tracking-tight">{title}</span>
              <span className="block text-[0.9375rem] leading-snug text-muted-foreground">
                {hint}
              </span>
            </span>
            <ChevronRight
              aria-hidden
              className="mt-1 size-5 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-primary"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
