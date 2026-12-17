import { Suspense } from 'react';
import { TestSetupScreen } from '@/components/lab/test-setup-screen';
import { requirePagePermission } from '@/server/auth/page-session';

export default async function LabTestsPage() {
  const auth = await requirePagePermission('lab.master.manage');
  return (
    <Suspense>
      <TestSetupScreen canCheck={auth.permissions.has('lab.result.verify')} />
    </Suspense>
  );
}
