import { redirect } from 'next/navigation';
import { workspaceBillingSettingsPath } from '@paper/shared';
import { auth } from '@/auth';
import { isBillingEnabled } from '@/lib/billing/config';
import { fetchWorkspaceBilling } from '@/lib/billing/worker';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ workspace?: string | string[] }> };

/** `?workspace=<id>` if the user belongs to it, else their personal (first) workspace. */
async function billingWorkspaceId(input: {
  webUserId: string;
  email: string;
  name: string | null;
  requested: string | null;
}): Promise<string | null> {
  try {
    if (input.requested) {
      const res = await fetchWorkspaceBilling({
        webUserId: input.webUserId,
        workspaceId: input.requested,
      });
      if (res.ok) return input.requested;
    }
    const ensured = await ensureWebWorkspace({
      webUserId: input.webUserId,
      email: input.email,
      name: input.name,
    });
    return ensured.workspaceId;
  } catch (error) {
    console.error(
      '[billing] could not resolve a workspace',
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

/**
 * Stable link for "Subscribe" buttons (the pricing page): signed out → login, then back here;
 * signed in → the workspace's Billing settings. Without billing configured → the dashboard.
 */
export default async function BillingRedirectPage({ searchParams }: Props) {
  const sp = await searchParams;
  const requested =
    typeof sp.workspace === 'string' && sp.workspace.trim() ? sp.workspace.trim() : null;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    const back = requested ? `/billing?workspace=${encodeURIComponent(requested)}` : '/billing';
    redirect(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }
  if (!isBillingEnabled()) {
    redirect('/dashboard');
  }
  const workspaceId = await billingWorkspaceId({
    webUserId: session.user.id,
    email,
    name: session.user.name ?? null,
    requested,
  });
  redirect(workspaceId ? workspaceBillingSettingsPath(workspaceId) : '/dashboard');
}
