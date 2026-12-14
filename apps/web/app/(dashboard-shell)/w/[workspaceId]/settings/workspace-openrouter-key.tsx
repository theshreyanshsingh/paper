'use client';

import type { WorkspaceAiKeyStatus } from '@paper/shared';
import { memo, useCallback, useEffect, useId, useState } from 'react';

/**
 * Workspace OpenRouter key ("bring your own key"). Any member sees whether a key is set (last 4
 * characters only); owners and admins can save, replace or remove it. The key itself never comes
 * back from the server.
 */

function formatDate(sec: number | null): string | null {
  if (sec == null) return null;
  return new Date(sec * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

async function readError(res: Response, fallback: string): Promise<string> {
  const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof j?.error === 'string' && j.error ? j.error : fallback;
}

export const WorkspaceOpenRouterKey = memo(function WorkspaceOpenRouterKey(props: { workspaceId: string }) {
  const { workspaceId } = props;
  const inputId = useId();
  const [status, setStatus] = useState<WorkspaceAiKeyStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const url = `/api/workspaces/${encodeURIComponent(workspaceId)}/ai-key`;

  useEffect(() => {
    let cancelled = false;
    setStatus(null);
    setLoadError(null);
    void (async () => {
      try {
        const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) throw new Error(await readError(res, 'Could not load the OpenRouter key.'));
        const next = (await res.json()) as WorkspaceAiKeyStatus;
        if (!cancelled) setStatus(next);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not load the OpenRouter key.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const save = useCallback(async () => {
    const apiKey = draft.trim();
    if (!apiKey) return;
    setBusy('save');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ apiKey }),
      });
      if (!res.ok) {
        setError(await readError(res, 'Could not save the key. Try again.'));
        return;
      }
      setStatus((await res.json()) as WorkspaceAiKeyStatus);
      setDraft('');
      setNotice('Key verified and saved.');
    } catch {
      setError('Could not save the key. Try again.');
    } finally {
      setBusy(null);
    }
  }, [draft, url]);

  const remove = useCallback(async () => {
    const after = status?.required
      ? 'New recordings and AI features stop until a new key is added.'
      : 'AI features will use Paper’s default key again.';
    if (!window.confirm(`Remove this workspace’s OpenRouter key? ${after}`)) {
      return;
    }
    setBusy('remove');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, { method: 'DELETE', credentials: 'same-origin' });
      if (!res.ok) {
        setError(await readError(res, 'Could not remove the key. Try again.'));
        return;
      }
      setStatus((await res.json()) as WorkspaceAiKeyStatus);
      setNotice('Key removed.');
    } catch {
      setError('Could not remove the key. Try again.');
    } finally {
      setBusy(null);
    }
  }, [status?.required, url]);

  const canEdit = status?.canEdit === true;
  const available = status?.available !== false;
  const added = formatDate(status?.addedAt ?? null);
  const verified = formatDate(status?.verifiedAt ?? null);

  return (
    <div className="max-w-md space-y-2">
      <label className="block text-xs font-medium text-neutral-700" htmlFor={inputId}>
        OpenRouter API key
      </label>
      <p className="text-[11px] leading-snug text-neutral-500">
        Use your own key for this workspace’s transcription, summaries, titles, translation, search and Ask Paper, billed
        to your{' '}
        <a
          href="https://openrouter.ai/keys"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-neutral-700"
        >
          OpenRouter account
        </a>
        .
      </p>

      {loadError ? (
        <p className="text-xs text-red-600">{loadError}</p>
      ) : !status ? (
        <p className="text-[11px] text-neutral-500">Loading…</p>
      ) : (
        <>
          <p className="text-xs text-neutral-800">
            {status.set ? (
              <>
                <span className="font-mono tracking-tight">••••{status.last4}</span>
                <span className="text-neutral-500">
                  {added ? ` · added ${added}` : ''}
                  {verified ? ` · verified ${verified}` : ''}
                </span>
              </>
            ) : status.required ? (
              <span className="text-amber-800">
                No key yet. Add one to record meetings and use AI in this workspace: Paper Cloud runs AI on your own
                OpenRouter key.
              </span>
            ) : (
              <span className="text-neutral-500">No key set. Paper’s default key is used.</span>
            )}
          </p>

          {!available ? (
            <p className="text-[11px] text-neutral-500">
              Not available on this server: it needs PAPER_BYOK_ENCRYPTION_KEY to store keys.
            </p>
          ) : null}

          {canEdit && available ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <input
                id={inputId}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={status.set ? 'Paste a new key to replace it' : 'sk-or-v1-…'}
                value={draft}
                disabled={busy !== null}
                onChange={(e) => setDraft(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={busy !== null || !draft.trim()}
                className="shrink-0 rounded-md bg-neutral-900 px-2 py-1 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                {busy === 'save' ? 'Checking…' : status.set ? 'Replace' : 'Save'}
              </button>
            </form>
          ) : null}

          {canEdit && status.set ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void remove()}
              className="rounded-md px-2 py-1 text-xs font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50"
            >
              {busy === 'remove' ? 'Removing…' : 'Remove key'}
            </button>
          ) : null}

          {!canEdit ? (
            <p className="text-[11px] text-neutral-500">Only workspace owners and admins can change this key.</p>
          ) : null}
        </>
      )}

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
      {notice ? <p className="text-[11px] text-neutral-500">{notice}</p> : null}
    </div>
  );
});
