import { canSeeGroup } from '@hmis/shared';
import { FlaskConical, Layers } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TileGrid } from '@/components/tile-grid';
import { requirePageSession } from '@/server/auth/page-session';

/**
 * Lab home (docs/16). LAB-01 brings the test setup; sample collection, results and reports
 * (LAB-02) add their tiles when they ship, and until then the page says so.
 */
export default async function LabHomePage() {
  const auth = await requirePageSession();
  if (!canSeeGroup('lab', auth.permissions)) notFound();
  const t = await getTranslations('lab.home');
  const tNav = await getTranslations('nav.groups');
  const canSetup = auth.permissions.has('lab.master.manage');
  const tiles = canSetup
    ? [
        { href: '/lab/tests', title: t('tests'), hint: t('testsHint'), icon: FlaskConical },
        { href: '/lab/panels', title: t('panels'), hint: t('panelsHint'), icon: Layers },
      ]
    : [];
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
