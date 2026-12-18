import { Suspense } from 'react';
import { CollectScreen } from '@/components/lab/collect-screen';
import { requirePagePermission } from '@/server/auth/page-session';

export default async function LabCollectPage() {
  await requirePagePermission('lab.sample.collect');
  return (
    <Suspense>
      <CollectScreen />
    </Suspense>
  );
}
