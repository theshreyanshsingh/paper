import { auth } from '@/auth';
import { redirect } from 'next/navigation';

import { ExtensionConnectClient } from './extension-connect-client';

type Props = { searchParams: Promise<{ state?: string; extId?: string }> };

export default async function ExtensionConnectPage({ searchParams }: Props) {
  const sp = await searchParams;
  const { state, extId } = sp;
  if (!state || !extId) {
    return (
      <div className="p-6 font-sans text-sm text-zinc-600">Invalid link. Open Paper from the extension.</div>
    );
  }
  const session = await auth();
  if (!session?.user) {
    const cb = encodeURIComponent(`/extension/connect?state=${state}&extId=${extId}`);
    redirect(`/login?callbackUrl=${cb}`);
  }
  return <ExtensionConnectClient state={state} extId={extId} />;
}
