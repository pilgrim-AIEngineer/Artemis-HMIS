import { canSeeGroup } from '@hmis/shared';
import { FlaskConical, Layers, TestTube } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TileGrid } from '@/components/tile-grid';
import { requirePageSession } from '@/server/auth/page-session';

/**
 * Lab home (docs/16): sample collection (LAB-02) for the technician, test setup (LAB-01) for the
 * pathologist. Result entry, verification and reports add their tiles when they ship; until then
 * the page says so.
 */
export default async function LabHomePage() {
  const auth = await requirePageSession();
  if (!canSeeGroup('lab', auth.permissions)) notFound();
  const t = await getTranslations('lab.home');
  const tNav = await getTranslations('nav.groups');
  const tiles = [
    ...(auth.permissions.has('lab.sample.collect')
      ? [{ href: '/lab/collect', title: t('collect'), hint: t('collectHint'), icon: TestTube }]
      : []),
    ...(auth.permissions.has('lab.master.manage')
      ? [
          { href: '/lab/tests', title: t('tests'), hint: t('testsHint'), icon: FlaskConical },
          { href: '/lab/panels', title: t('panels'), hint: t('panelsHint'), icon: Layers },
        ]
      : []),
  ];
  return (
    <div className="space-y-6">
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{tNav('lab')}</h1>
      {tiles.length > 0 && <TileGrid tiles={tiles} />}
      <p className="max-w-3xl rounded-xl border bg-card p-5 text-muted-foreground shadow-card">
        {t('next')}
      </p>
    </div>
  );
}
