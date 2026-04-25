import { auth } from '@/auth';
import { safeCallbackUrl } from '@/lib/safe-callback-url';
import { redirect } from 'next/navigation';

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceId: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    const { workspaceId } = await params;
    const path = `/w/${workspaceId}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(safeCallbackUrl(path, '/'))}`);
  }
  return <div className="min-h-dvh bg-white text-neutral-900">{children}</div>;
}
