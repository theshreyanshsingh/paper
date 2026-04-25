import { auth } from '@/auth';
import { redirect } from 'next/navigation';

import { ExtensionConnectClient } from './extension-connect-client';
import { ExtensionConnectShell } from './extension-connect-shell';

type Props = { searchParams: Promise<{ state?: string; extId?: string }> };

export default async function ExtensionConnectPage({ searchParams }: Props) {
  const sp = await searchParams;
  const { state, extId } = sp;
  if (!state || !extId) {
    return (
      <ExtensionConnectShell
        title="Welcome back!"
        message="Invalid link. Open Paper from the extension and try again."
      />
    );
  }
  const session = await auth();
  if (!session?.user) {
    const cb = encodeURIComponent(`/extension/connect?state=${state}&extId=${extId}`);
    redirect(`/login?callbackUrl=${cb}`);
  }
  return <ExtensionConnectClient state={state} extId={extId} />;
}
