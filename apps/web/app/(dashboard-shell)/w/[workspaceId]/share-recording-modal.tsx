'use client';

import type { WorkspaceTeamSnapshot } from '@/lib/workspace-api';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as ReactDOM from 'react-dom';

/** Minimal shape for the share dialog (avoids pulling server-only `recordings` helpers into this chunk). */
export type ShareRecordingModalRecording = {
  id: string;
  title: string | null;
  sourceTabTitle: string | null;
};

type ShareRecipient = {
  userId: string;
  email: string;
  name: string | null;
};

function titleForRecording(recording: ShareRecordingModalRecording): string {
  return recording.title?.trim() || recording.sourceTabTitle?.trim() || 'Untitled meeting';
}

function isWorkspaceTeamSnapshot(data: unknown): data is WorkspaceTeamSnapshot {
  if (!data || typeof data !== 'object') return false;
  const o = data as Record<string, unknown>;
  return (
    typeof o.currentUserId === 'string' &&
    typeof o.currentUserRole === 'string' &&
    typeof o.membersCanInvite === 'boolean' &&
    Array.isArray(o.members) &&
    Array.isArray(o.pendingInvites)
  );
}

function isShareRecipient(x: unknown): x is ShareRecipient {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return typeof o.userId === 'string' && typeof o.email === 'string' && ('name' in o ? o.name === null || typeof o.name === 'string' : true);
}

export function ShareRecordingModal(props: {
  workspaceId: string;
  recording: ShareRecordingModalRecording;
  onClose: () => void;
  onShared?: () => void;
}) {
  const { workspaceId, recording, onClose, onShared } = props;
  const router = useRouter();
  const [reloadKey, setReloadKey] = useState(0);
  const [snapshot, setSnapshot] = useState<WorkspaceTeamSnapshot | null>(null);
  const [sharedWith, setSharedWith] = useState<ShareRecipient[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);

  const retry = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSnapshot(null);
    setSharedWith(null);
    setLoadError(null);
    setSelected(new Set());

    void (async () => {
      try {
        const teamRes = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/team`, {
          credentials: 'same-origin',
        });
        const teamRaw: unknown = await teamRes.json().catch(() => null);
        if (!teamRes.ok) {
          const msg =
            teamRaw &&
            typeof teamRaw === 'object' &&
            'error' in teamRaw &&
            (typeof (teamRaw as { error: unknown }).error === 'string' ||
              typeof (teamRaw as { error: unknown }).error === 'number')
              ? String((teamRaw as { error: unknown }).error)
              : `Could not load team (${teamRes.status})`;
          throw new Error(msg);
        }
        if (!isWorkspaceTeamSnapshot(teamRaw)) {
          throw new Error('Team data was incomplete. Try again.');
        }
        if (cancelled) return;
        setSnapshot(teamRaw);

        const sharesRes = await fetch(
          `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recording.id)}/shares`,
          { credentials: 'same-origin' }
        );
        const sharesRaw: unknown = await sharesRes.json().catch(() => null);
        if (!sharesRes.ok) {
          const msg =
            sharesRaw &&
            typeof sharesRaw === 'object' &&
            'error' in sharesRaw &&
            (typeof (sharesRaw as { error: unknown }).error === 'string' ||
              typeof (sharesRaw as { error: unknown }).error === 'number')
              ? String((sharesRaw as { error: unknown }).error)
              : `Could not load who has access (${sharesRes.status})`;
          throw new Error(msg);
        }
        if (!sharesRaw || typeof sharesRaw !== 'object' || !('sharedWith' in sharesRaw)) {
          throw new Error('Share list response was invalid. Try again.');
        }
        const list = (sharesRaw as { sharedWith: unknown }).sharedWith;
        if (!Array.isArray(list) || !list.every(isShareRecipient)) {
          throw new Error('Share list was incomplete. Try again.');
        }
        if (!cancelled) setSharedWith(list);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not load sharing');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [workspaceId, recording.id, reloadKey]);

  const sharedUserIds = useMemo(() => new Set((sharedWith ?? []).map((s) => s.userId)), [sharedWith]);

  const addableTeammates = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.members.filter(
      (m) => m.userId !== snapshot.currentUserId && !sharedUserIds.has(m.userId)
    );
  }, [snapshot, sharedUserIds]);

  const toggle = (userId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const onContinue = () => {
    const ids = [...selected];
    if (ids.length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/recordings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(recording.id)}/share`,
          {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sharedWithUserIds: ids }),
          }
        );
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          alert(j.error ?? 'Could not share meeting');
          return;
        }
        // The caller refreshes its own list (keeping search/pagination); otherwise refresh the route.
        if (onShared) onShared();
        else router.refresh();
        onClose();
      } catch {
        alert('Network error. Try again.');
      } finally {
        setBusy(false);
      }
    })();
  };

  const loading = snapshot == null || sharedWith == null;

  if (typeof document === 'undefined') return null;

  return ReactDOM.createPortal(
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-recording-heading"
    >
      <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close" onClick={() => !busy && onClose()} />
      <div className="relative w-full max-w-md rounded-xl border border-neutral-200 bg-white p-5 shadow-xl">
        <h2 id="share-recording-heading" className="text-sm font-semibold text-neutral-900">
          Share meeting
        </h2>
        <p className="mt-1 text-xs text-neutral-500">
          People you add can open this recording from <span className="font-medium">Shared with me</span> in this
          workspace.
        </p>
        <p className="mt-2 truncate text-xs font-medium text-neutral-800" title={titleForRecording(recording)}>
          {titleForRecording(recording)}
        </p>

        <div className="mt-5 max-h-[min(52vh,340px)] space-y-5 overflow-y-auto pr-0.5">
          {loadError ? (
            <div className="rounded-lg border border-red-100 bg-red-50/80 p-3">
              <p className="text-xs font-medium text-red-900">Couldn&apos;t load sharing</p>
              <p className="mt-1 break-words text-xs text-red-800">{loadError}</p>
              <button
                type="button"
                onClick={() => retry()}
                className="mt-3 rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-900 hover:bg-red-50"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-5" aria-busy="true">
              <div>
                <div className="h-3 w-36 animate-pulse rounded bg-neutral-200" />
                <div className="mt-2 space-y-2 rounded-lg border border-neutral-100 bg-neutral-50/80 p-2">
                  <div className="h-10 animate-pulse rounded-md bg-neutral-200/60" />
                  <div className="h-10 animate-pulse rounded-md bg-neutral-200/40" />
                </div>
              </div>
              <div>
                <div className="h-3 w-40 animate-pulse rounded bg-neutral-200" />
                <div className="mt-2 space-y-2">
                  <div className="h-9 animate-pulse rounded-md bg-neutral-100" />
                  <div className="h-9 animate-pulse rounded-md bg-neutral-100" />
                </div>
              </div>
            </div>
          ) : (
            <>
              <section aria-labelledby="share-has-access-heading">
                <h3
                  id="share-has-access-heading"
                  className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500"
                >
                  Currently shared with
                </h3>
                <div className="mt-2 space-y-1 rounded-lg border border-neutral-100 bg-neutral-50/80 p-2">
                  {(sharedWith ?? []).length === 0 ? (
                    <p className="px-1 py-2 text-xs leading-relaxed text-neutral-600">
                      Only you can open this recording until you grant access to someone below.
                    </p>
                  ) : (
                    (sharedWith ?? []).map((s) => {
                      const label = s.name?.trim() || s.email;
                      return (
                        <div key={s.userId} className="flex items-start gap-2 rounded-md px-2 py-2 text-xs">
                          <span
                            className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-emerald-600 bg-emerald-50 text-[10px] text-emerald-800"
                            aria-hidden
                          >
                            ✓
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-neutral-900">{label}</span>
                            <span className="mt-0.5 block truncate text-[11px] text-neutral-500">{s.email}</span>
                          </span>
                          <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-neutral-500 ring-1 ring-neutral-200/80">
                            Can view
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              <section aria-labelledby="share-add-heading">
                <h3
                  id="share-add-heading"
                  className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500"
                >
                  Add workspace members
                </h3>
                {addableTeammates.length === 0 ? (
                  <p className="mt-2 text-xs leading-relaxed text-neutral-600">
                    {snapshot.members.filter((m) => m.userId !== snapshot.currentUserId).length === 0
                      ? 'Invite teammates in Teams to share recordings with them.'
                      : 'Everyone else in this workspace already has access.'}
                  </p>
                ) : (
                  <div className="mt-2 space-y-0.5">
                    {addableTeammates.map((m) => {
                      const checked = selected.has(m.userId);
                      const label = m.name?.trim() || m.email;
                      return (
                        <label
                          key={m.userId}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-xs hover:bg-neutral-50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(m.userId)}
                            className="rounded border-neutral-300 accent-neutral-900"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-neutral-900">{label}</span>
                            <span className="mt-0.5 block truncate text-[11px] text-neutral-500">{m.email}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-2 border-t border-neutral-100 pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose()}
            className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || loadError != null || loading}
            onClick={() => onContinue()}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Working…' : 'Continue'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
