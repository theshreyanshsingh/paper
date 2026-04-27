'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useCallback, useId, useState } from 'react';

const ease: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

type Props = {
  open: boolean;
  workspaceId: string;
  onClose: () => void;
  onCreated?: (channel: { id: string; slug: string; name: string; createdAt: number }) => void;
};

export function CreateChannelModal({ open, workspaceId, onClose, onCreated }: Props) {
  const router = useRouter();
  const titleId = useId();
  const nameFieldId = useId();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = useCallback(async () => {
    const t = name.trim();
    if (!t || t.length > 80) {
      setErr('Enter a name (1–80 characters).');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: t }),
      });
      const data: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(
          typeof data === 'object' && data && 'error' in data
            ? String((data as { error: unknown }).error)
            : 'Could not create channel.',
        );
        return;
      }
      const ch =
        typeof data === 'object' && data && 'channel' in data
          ? (data as { channel: { id: string; slug: string; name: string; createdAt: number } }).channel
          : null;
      if (ch) {
        onCreated?.(ch);
        setName('');
        onClose();
        router.push(`/w/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(ch.id)}`);
        router.refresh();
      }
    } catch {
      setErr('Network error. Try again.');
    } finally {
      setBusy(false);
    }
  }, [name, onClose, onCreated, router, workspaceId]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[300] flex items-end justify-center bg-black/25 p-4 sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease }}
          role="presentation"
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            role="dialog"
            aria-modal
            aria-labelledby={titleId}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-lg"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.22, ease }}
          >
            <div className="border-b border-neutral-100 px-4 py-3 sm:px-5 sm:py-4">
              <h2 id={titleId} className="text-sm font-semibold text-neutral-900">
                New channel
              </h2>
              <p className="mt-1 text-xs text-neutral-500">
                You can invite people from your team after the channel is created.
              </p>
            </div>
            <div className="px-4 py-3 sm:px-5 sm:py-4">
              <label className="block text-xs font-medium text-neutral-700" htmlFor={nameFieldId}>
                Channel name
              </label>
              <input
                id={nameFieldId}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit();
                }}
                placeholder="e.g. product-launch"
                className="mt-1.5 w-full rounded-md border border-neutral-200 bg-white px-2.5 py-2 text-sm text-neutral-900 outline-none ring-0 placeholder:text-neutral-400 focus:border-neutral-400"
                autoFocus
                disabled={busy}
              />
              {err ? <p className="mt-2 text-xs text-red-600">{err}</p> : null}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3 sm:px-5">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-neutral-600 transition hover:bg-neutral-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy}
                className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-900 transition hover:bg-neutral-50 disabled:opacity-50"
              >
                {busy ? 'Creating…' : 'Create'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
