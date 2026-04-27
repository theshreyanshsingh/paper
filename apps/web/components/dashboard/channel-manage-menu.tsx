'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { useWorkspaceChannelMutations } from './workspace-channel-mutations';

const ease: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

function DotsIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
    >
      <circle cx="12" cy="5" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="12" cy="19" r="1.5" />
    </svg>
  );
}

const triggerClassDefault =
  'inline-flex size-7 items-center justify-center rounded-md text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900';

type Props = {
  workspaceId: string;
  channelId: string;
  channelName: string;
  /** When false, hide the control (e.g. compact sidebar). */
  show?: boolean;
  className?: string;
  onRenamed?: (name: string) => void;
  /**
   * `sidebarRow` — only show the ⋮ on `group` hover; parent row must be `className="group"`.
   * The channel name link + menu are one row.
   */
  triggerVariant?: 'default' | 'sidebarRow';
};

export function ChannelManageMenu({
  workspaceId,
  channelId,
  channelName,
  show = true,
  className = '',
  onRenamed,
  triggerVariant = 'default',
}: Props) {
  const router = useRouter();
  const { notifyRenamed, notifyDeleted } = useWorkspaceChannelMutations();
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(channelName);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const renameTitleId = useId();
  const deleteTitleId = useId();

  useEffect(() => {
    if (renameOpen) {
      setNameDraft(channelName);
    }
  }, [channelName, renameOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const apiBase = `/api/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}`;

  const runRename = useCallback(async () => {
    const t = nameDraft.trim();
    if (!t || t.length > 80) {
      setErr('Enter a name (1–80 characters).');
      return;
    }
    if (t === channelName) {
      setRenameOpen(false);
      setMenuOpen(false);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(apiBase, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: t }),
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(
          typeof data === 'object' && data && 'error' in data
            ? String((data as { error: unknown }).error)
            : 'Could not rename channel.',
        );
        return;
      }
      const nextName =
        typeof data === 'object' && data && 'channel' in data
          ? String((data as { channel: { name?: string } }).channel.name ?? t)
          : t;
      notifyRenamed(channelId, nextName);
      onRenamed?.(nextName);
      setRenameOpen(false);
      setMenuOpen(false);
      router.refresh();
    } catch {
      setErr('Network error. Try again.');
    } finally {
      setBusy(false);
    }
  }, [apiBase, channelId, channelName, nameDraft, notifyRenamed, onRenamed, router]);

  const runDelete = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(apiBase, { method: 'DELETE' });
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(
          typeof data === 'object' && data && 'error' in data
            ? String((data as { error: unknown }).error)
            : 'Could not delete channel.',
        );
        return;
      }
      notifyDeleted(channelId);
      setDeleteOpen(false);
      setMenuOpen(false);
      router.refresh();
    } catch {
      setErr('Network error. Try again.');
    } finally {
      setBusy(false);
    }
  }, [apiBase, channelId, notifyDeleted, router]);

  if (!show) {
    return null;
  }

  const triggerClass =
    triggerVariant === 'sidebarRow'
      ? [
          'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 transition',
          'hover:bg-black/5 hover:text-neutral-900',
          'max-md:opacity-100 max-md:pointer-events-auto',
          menuOpen
            ? 'z-[1] opacity-100 pointer-events-auto'
            : 'md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:focus-visible:pointer-events-auto md:focus-visible:opacity-100',
        ].join(' ')
      : triggerClassDefault;

  return (
    <div
      className={`relative shrink-0 ${className}`}
      ref={menuRef}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Channel actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((o) => !o)}
        className={triggerClass}
      >
        <DotsIcon />
      </button>
      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-0 top-full z-[220] mt-1 w-40 overflow-hidden rounded-md border border-neutral-200 bg-white py-0.5 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full px-2 py-1 text-left text-xs text-neutral-800 transition hover:bg-neutral-50"
            onClick={() => {
              setMenuOpen(false);
              setErr(null);
              setRenameOpen(true);
            }}
          >
            Rename channel
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full px-2 py-1 text-left text-xs text-red-600 transition hover:bg-red-50"
            onClick={() => {
              setMenuOpen(false);
              setErr(null);
              setDeleteOpen(true);
            }}
          >
            Delete channel
          </button>
        </div>
      ) : null}

      <AnimatePresence>
        {renameOpen ? (
          <motion.div
            className="fixed inset-0 z-[300] flex items-end justify-center bg-black/25 p-4 sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease }}
            role="presentation"
            onMouseDown={(e) => e.target === e.currentTarget && !busy && setRenameOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal
              aria-labelledby={renameTitleId}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-lg"
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.22, ease }}
            >
              <div className="border-b border-neutral-100 px-4 py-3 sm:px-5 sm:py-4">
                <h2 id={renameTitleId} className="text-sm font-semibold text-neutral-900">
                  Rename channel
                </h2>
              </div>
              <div className="px-4 py-3 sm:px-5 sm:py-4">
                <label className="block text-xs font-medium text-neutral-700" htmlFor={`${renameTitleId}-name`}>
                  Channel name
                </label>
                <input
                  id={`${renameTitleId}-name`}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runRename();
                  }}
                  className="mt-1.5 w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-900 outline-none ring-0 placeholder:text-neutral-400 focus:border-neutral-400"
                  autoFocus
                  disabled={busy}
                />
                {err ? <p className="mt-2 text-xs text-red-600">{err}</p> : null}
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => {
                    if (!busy) {
                      setRenameOpen(false);
                      setErr(null);
                    }
                  }}
                  disabled={busy}
                  className="rounded-md px-2 py-1 text-xs font-medium text-neutral-600 transition hover:bg-neutral-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void runRename()}
                  disabled={busy}
                  className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-900 transition hover:bg-neutral-50 disabled:opacity-50"
                >
                  {busy ? 'Saving…' : 'Save'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {deleteOpen ? (
          <motion.div
            className="fixed inset-0 z-[300] flex items-end justify-center bg-black/25 p-4 sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease }}
            role="presentation"
            onMouseDown={(e) => e.target === e.currentTarget && !busy && setDeleteOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal
              aria-labelledby={deleteTitleId}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-lg"
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.22, ease }}
            >
              <div className="border-b border-neutral-100 px-4 py-3 sm:px-5 sm:py-4">
                <h2 id={deleteTitleId} className="text-sm font-semibold text-neutral-900">
                  Delete channel?
                </h2>
                <p className="mt-1 text-xs text-neutral-500">
                  This removes “{channelName}” and its messages for everyone. Only workspace owners and admins
                  can delete. This cannot be undone.
                </p>
              </div>
              {err ? <p className="px-4 py-2 text-xs text-red-600 sm:px-5">{err}</p> : null}
              <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => {
                    if (!busy) {
                      setDeleteOpen(false);
                      setErr(null);
                    }
                  }}
                  disabled={busy}
                  className="rounded-md px-2 py-1 text-xs font-medium text-neutral-600 transition hover:bg-neutral-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void runDelete()}
                  disabled={busy}
                  className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50"
                >
                  {busy ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
