'use client';

import { safeCallbackUrl } from '@/lib/safe-callback-url';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useState } from 'react';

type Preview = {
  email: string;
  workspaceId: string;
  workspaceName: string;
  expiresAt: number | null;
};

export function InviteAcceptClient({ token }: { token: string }) {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [acceptErr, setAcceptErr] = useState<string | null>(null);

  const callbackPath = `/invite/${encodeURIComponent(token)}`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/invites/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const data = (await res.json().catch(() => null)) as Preview | { error?: string } | null;
        if (cancelled) return;
        if (!res.ok || !data || 'error' in data) {
          setLoadErr('This invitation is invalid or has expired.');
          return;
        }
        setPreview(data as Preview);
      } catch {
        if (!cancelled) setLoadErr('Could not load invitation.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const sessionEmail = session?.user?.email?.trim().toLowerCase() ?? '';
  const inviteEmail = preview?.email.trim().toLowerCase() ?? '';
  const emailMatches = Boolean(sessionEmail && inviteEmail && sessionEmail === inviteEmail);

  const onAccept = useCallback(async () => {
    setAcceptErr(null);
    setBusy(true);
    try {
      const res = await fetch('/api/invites/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ token }),
      });
      const data = (await res.json().catch(() => ({}))) as { workspaceId?: string; error?: string };
      if (!res.ok) {
        setAcceptErr(data.error ?? 'Could not accept invitation.');
        return;
      }
      router.replace(data.workspaceId ? `/w/${encodeURIComponent(data.workspaceId)}` : '/dashboard');
      router.refresh();
    } catch {
      setAcceptErr('Network error. Try again.');
    } finally {
      setBusy(false);
    }
  }, [token, router]);

  if (loadErr) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center px-4 py-12">
        <h1 className="text-lg font-semibold text-neutral-900">Invitation unavailable</h1>
        <p className="mt-2 text-sm text-neutral-600">{loadErr}</p>
        <Link href="/dashboard" className="mt-6 text-sm font-medium text-neutral-900 underline">
          Go to dashboard
        </Link>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="mx-auto flex min-h-[40vh] max-w-md items-center justify-center px-4 py-12 text-sm text-neutral-500">
        Loading…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-400">Workspace invite</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-900">Join {preview.workspaceName}</h1>
      <p className="mt-3 text-sm leading-relaxed text-neutral-600">
        This invitation was sent to <span className="font-medium text-neutral-800">{preview.email}</span>. Sign in or
        create a Paper account with that email, then accept below.
      </p>

      {status === 'loading' ? (
        <p className="mt-8 text-sm text-neutral-500">Checking your session…</p>
      ) : !session?.user ? (
        <div className="mt-8 space-y-3">
          <Link
            href={`/login?callbackUrl=${encodeURIComponent(safeCallbackUrl(callbackPath, '/'))}`}
            className="inline-flex rounded-md bg-neutral-900 px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800"
          >
            Sign in to accept
          </Link>
          <p className="text-xs text-neutral-500">
            New to Paper? Use the same email after sign-up; you&apos;ll return here automatically.
          </p>
        </div>
      ) : !emailMatches ? (
        <div className="mt-8 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          You&apos;re signed in as <span className="font-medium">{session.user.email}</span>, but this invite is for{' '}
          <span className="font-medium">{preview.email}</span>. Sign out and sign in with the invited email.
        </div>
      ) : (
        <div className="mt-8 space-y-3">
          {acceptErr ? <p className="text-sm text-red-600">{acceptErr}</p> : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAccept()}
            className="inline-flex rounded-md bg-neutral-900 px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {busy ? 'Joining…' : 'Accept invitation'}
          </button>
        </div>
      )}
    </div>
  );
}
