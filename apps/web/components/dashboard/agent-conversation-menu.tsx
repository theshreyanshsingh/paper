'use client';

import { useAgentThreads, type AgentThreadRow } from '@/components/dashboard/agent-threads-context';
import { dashboardThreadHref } from '@/components/dashboard/agent-thread-href';
import type { PlusIconHandle } from '@/components/dashboard/icons/plus-icon';
import { PlusIcon } from '@/components/dashboard/icons/plus-icon';
import { AnimatePresence, motion } from 'framer-motion';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

const ease: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

function ThreeDotsGlyph({ className = '' }: { className?: string }) {
  return (
    <svg className={className} width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

/** Header label next to chevron — shows current thread title from context + URL. */
export function DashboardAgentChatTitle({ threads }: { threads: AgentThreadRow[] }) {
  const searchParams = useSearchParams();
  const tid = searchParams.get('thread');
  const row = tid ? threads.find((t) => t.id === tid) : null;
  const label = row?.title?.trim() ? row.title.trim() : 'New chat';
  return (
    <span className="max-w-[min(18rem,calc(100vw-11rem))] truncate text-left" title={label}>
      {label}
    </span>
  );
}

type MenuPanelProps = {
  threads: AgentThreadRow[];
  onNavigate: () => void;
  plusIconRef: RefObject<PlusIconHandle | null>;
  patchThreadTitle: (threadId: string, title: string | null) => void;
  refreshThreads: () => Promise<void>;
  removeThread: (threadId: string) => void;
};

/*
function ExpandPanelsGlyph({ className = '' }: { className?: string }) {
  return (
    <svg className={className} width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
      <path
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7M3 9V3h6M21 15v6h-6"
      />
    </svg>
  );
}
*/

function AgentConversationMenuPanelInner({
  threads,
  onNavigate,
  plusIconRef,
  patchThreadTitle,
  refreshThreads,
  removeThread,
}: MenuPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  /** Threads span the user's workspaces; each row's own workspace is the one to target. */
  const { homeWorkspaceId } = useAgentThreads();
  const activeFromUrl = searchParams.get('thread');
  const activeThreadId = activeFromUrl;
  /** Hide “+ New chat” when dashboard has no thread in the URL (already a fresh composer). */
  const showNewChatMenuItem = Boolean(activeFromUrl?.trim());
  const [portalReady, setPortalReady] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<AgentThreadRow | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AgentThreadRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    if (!menuOpenId) return;
    const onDoc = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('[data-agent-thread-popover="true"]')) return;
      setMenuOpenId(null);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [menuOpenId]);
  const submitRename = useCallback(async () => {
    if (!renameTarget) return;
    const title = renameDraft.trim();
    if (!title) {
      setRenameError('Enter a title');
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      const res = await fetch(
        `/api/agent/threads/${encodeURIComponent(renameTarget.id)}?workspaceId=${encodeURIComponent(renameTarget.workspaceId ?? homeWorkspaceId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title }),
        }
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? `${res.status}`);
      }
      patchThreadTitle(renameTarget.id, title);
      await refreshThreads();
      setRenameTarget(null);
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : 'Rename failed');
    } finally {
      setRenameBusy(false);
    }
  }, [renameDraft, renameTarget, patchThreadTitle, refreshThreads, homeWorkspaceId]);

  const submitDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/agent/threads/${encodeURIComponent(deleteTarget.id)}?workspaceId=${encodeURIComponent(deleteTarget.workspaceId ?? homeWorkspaceId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? `${res.status}`);
      }
      removeThread(deleteTarget.id);
      if (activeFromUrl === deleteTarget.id) {
        router.replace('/dashboard', { scroll: false });
        window.dispatchEvent(new CustomEvent('paper:new-chat'));
      }
      await refreshThreads();
      setDeleteTarget(null);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Delete failed');
    } finally {
      setDeleteBusy(false);
    }
  }, [deleteTarget, activeFromUrl, removeThread, refreshThreads, router, homeWorkspaceId]);

  const [conversationFullscreen, setConversationFullscreen] = useState(false);

  useEffect(() => {
    if (!conversationFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConversationFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [conversationFullscreen]);

  /**
   * Open a thread. We bypass `<Link>` here and drive the navigation with the router directly so
   * the click is not swallowed by the parent dropdown's outside-click handler, the AnimatePresence
   * exit animation, or a Suspense boundary on the unmount path. The router push is synchronous,
   * which guarantees the URL changes before the menu starts closing.
   */
  const openThread = useCallback(
    (t: AgentThreadRow) => {
      const ws = t.workspaceId && t.workspaceId !== homeWorkspaceId ? t.workspaceId : null;
      router.push(dashboardThreadHref(t.id, ws));
      onNavigate();
    },
    [router, onNavigate, homeWorkspaceId]
  );

  const conversationItemsDropdown = useMemo(() => {
    return threads.map((t) => {
      const displayTitle = t.title?.trim() ? t.title : 'New chat';
      const active = activeThreadId === t.id;
      return (
        <li key={t.id} className="group/thread relative">
          {/*
            Full-width clickable row. We use a button + explicit router.push instead of <Link> so
            navigation isn't dependent on Link's internal click handling, which can race with the
            menu's exit animation. Right padding leaves room for the 3-dot overlay below.
          */}
          <button
            type="button"
            className={`block w-full min-w-0 truncate rounded-md py-1.5 pl-2 pr-9 text-left text-xs transition ${
              active
                ? 'bg-neutral-100 font-medium text-neutral-900'
                : 'text-neutral-800 hover:bg-neutral-50'
            }`}
            title={displayTitle}
            onClick={() => openThread(t)}
          >
            {displayTitle}
          </button>
          {/*
            3-dot trigger overlays the right edge. `pointer-events-none` while invisible lets taps
            on that area fall through to the row button — critical on mobile, where there is no
            hover and the button would otherwise capture every touch on the right of the row.
          */}
          <div
            className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center"
            data-agent-thread-popover="true"
          >
            <button
              type="button"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition hover:text-neutral-900 ${
                active
                  ? 'text-neutral-600 opacity-100 hover:bg-neutral-200/70'
                  : 'text-neutral-500 opacity-0 pointer-events-none hover:bg-neutral-200/75 group-hover/thread:opacity-100 group-hover/thread:pointer-events-auto'
              } focus-visible:opacity-100 focus-visible:pointer-events-auto`}
              aria-label="Conversation options"
              aria-expanded={menuOpenId === t.id}
              aria-haspopup="menu"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpenId((id) => (id === t.id ? null : t.id));
              }}
            >
              <ThreeDotsGlyph className="h-4 w-4" />
            </button>
            {menuOpenId === t.id ? (
              <ul
                role="menu"
                className="absolute right-0 top-full z-[5] mt-0.5 min-w-[10rem] rounded-lg border border-neutral-200 bg-white py-1 text-left shadow-lg"
              >
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
                    onClick={() => {
                      setRenameTarget(t);
                      setRenameDraft(t.title?.trim() ?? '');
                      setRenameError(null);
                      setMenuOpenId(null);
                    }}
                  >
                    Rename…
                  </button>
                </li>
                <li role="none">
                  <button
                    type="button"
                    role="menuitem"
                    className="w-full px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50"
                    onClick={() => {
                      setDeleteTarget(t);
                      setDeleteError(null);
                      setMenuOpenId(null);
                    }}
                  >
                    Delete…
                  </button>
                </li>
              </ul>
            ) : null}
          </div>
        </li>
      );
    });
  }, [threads, activeThreadId, menuOpenId, openThread]);

  const conversationItemsSheet = useMemo(() => {
    return threads.map((t) => {
      const displayTitle = t.title?.trim() ? t.title : 'New chat';
      const active = activeThreadId === t.id;
      return (
        <li key={`sheet-${t.id}`} className="group/thread relative border-b border-neutral-100 last:border-b-0">
          {/* Full-row tap target with explicit router push (same rationale as the dropdown row). */}
          <button
            type="button"
            className={`block w-full min-w-0 truncate py-3 pl-4 pr-12 text-left text-sm transition ${
              active
                ? 'bg-neutral-100 font-medium text-neutral-900'
                : 'text-neutral-800 hover:bg-neutral-50'
            }`}
            title={displayTitle}
            onClick={() => {
              openThread(t);
              setConversationFullscreen(false);
            }}
          >
            {displayTitle}
          </button>
          <div
            className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center"
            data-agent-thread-popover="true"
          >
            <button
              type="button"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition hover:text-neutral-900 ${
                active
                  ? 'text-neutral-600 opacity-100 hover:bg-neutral-200/70'
                  : 'text-neutral-500 opacity-100 hover:bg-neutral-200/75'
              } focus-visible:opacity-100`}
              aria-label="Conversation options"
              aria-expanded={menuOpenId === t.id}
              aria-haspopup="menu"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpenId((id) => (id === t.id ? null : t.id));
              }}
            >
              <ThreeDotsGlyph className="h-4 w-4" />
            </button>
              {menuOpenId === t.id ? (
                <ul
                  role="menu"
                  className="absolute right-2 top-full z-[5] mt-0.5 min-w-[10rem] rounded-lg border border-neutral-200 bg-white py-1 text-left shadow-lg"
                >
                  <li role="none">
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full px-3 py-2 text-left text-xs text-neutral-800 hover:bg-neutral-50"
                      onClick={() => {
                        setRenameTarget(t);
                        setRenameDraft(t.title?.trim() ?? '');
                        setRenameError(null);
                        setMenuOpenId(null);
                      }}
                    >
                      Rename…
                    </button>
                  </li>
                  <li role="none">
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50"
                      onClick={() => {
                        setDeleteTarget(t);
                        setDeleteError(null);
                        setMenuOpenId(null);
                      }}
                    >
                      Delete…
                    </button>
                  </li>
                </ul>
              ) : null}
            </div>
        </li>
      );
    });
  }, [threads, activeThreadId, menuOpenId, openThread]);

  return (
    <>
      {showNewChatMenuItem ? (
        <>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs font-medium text-neutral-900 transition hover:bg-neutral-50"
            onMouseEnter={() => plusIconRef.current?.startAnimation()}
            onMouseLeave={() => plusIconRef.current?.stopAnimation()}
            onClick={() => {
              onNavigate();
              window.dispatchEvent(new CustomEvent('paper:new-chat'));
            }}
          >
            <PlusIcon ref={plusIconRef} size={12} className="shrink-0 text-neutral-700" isAnimated />
            <span>New chat</span>
          </button>
          <div className="my-0.5 border-t border-neutral-100" role="none" />
        </>
      ) : null}
      <div className="flex items-center gap-2 px-2 py-1">
        <p className="m-0 text-[10px] font-medium uppercase tracking-wide text-neutral-400">Conversations</p>
        {/* Expand fullscreen conversation list — hidden for now
        <button
          type="button"
          className="inline-flex h-7 shrink-0 items-center justify-center rounded-md p-1 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-300"
          aria-label="Expand conversation list"
          title="Expand"
          onClick={() => {
            setConversationFullscreen(true);
            onNavigate();
          }}
        >
          <ExpandPanelsGlyph className="h-4 w-4" />
        </button>
        */}
      </div>
      {threads.length === 0 ? (
        <p className="px-2.5 pb-2.5 text-xs leading-snug text-neutral-500">
          No conversations yet. Chats with the Paper agent will show here.
        </p>
      ) : (
        <ul className="paper-scrollbar-hidden max-h-52 min-h-0 overflow-y-auto px-1 pb-2 [scrollbar-gutter:stable]" aria-label="Paper agent conversations">
          {conversationItemsDropdown}
        </ul>
      )}

      {portalReady
        ? createPortal(
            <AnimatePresence>
              {conversationFullscreen ? (
                <motion.div
                  key="agent-conv-sheet"
                  className="fixed inset-0 z-[245] flex items-end justify-center sm:items-center sm:p-4"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15, ease }}
                >
                  <button
                    type="button"
                    className="absolute inset-0 bg-black/40"
                    aria-label="Close conversation list"
                    onClick={() => setConversationFullscreen(false)}
                  />
                  <motion.div
                    role="dialog"
                    aria-modal
                    aria-label="All conversations"
                    className="relative z-[1] flex max-h-[min(92dvh,760px)] w-full flex-col overflow-hidden rounded-t-2xl border border-neutral-200 bg-white shadow-2xl sm:max-h-[min(82dvh,720px)] sm:w-full sm:max-w-xl sm:rounded-2xl"
                    initial={{ y: 28, opacity: 0.98 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 24, opacity: 0 }}
                    transition={{ duration: 0.22, ease }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-3">
                      <h2 className="text-sm font-semibold tracking-tight text-neutral-900">Conversations</h2>
                      <button
                        type="button"
                        className="rounded-lg px-2 py-1 text-xs font-medium text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-900"
                        onClick={() => setConversationFullscreen(false)}
                      >
                        Close
                      </button>
                    </div>
                    {threads.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-neutral-500">
                        No conversations yet. Chats with the Paper agent will show here.
                      </p>
                    ) : (
                      <ul className="paper-scrollbar-hidden m-0 max-h-[min(78dvh,640px)] list-none overflow-y-auto p-0 sm:max-h-[min(70dvh,600px)]">
                        {conversationItemsSheet}
                      </ul>
                    )}
                  </motion.div>
                </motion.div>
              ) : null}
              {renameTarget ? (
                <motion.div
                  key="rename-modal"
                  className="fixed inset-0 z-[260] flex items-center justify-center p-4"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12, ease }}
                >
                  <button
                    type="button"
                    className="absolute inset-0 bg-black/45"
                    aria-label="Close"
                    onClick={() => !renameBusy && setRenameTarget(null)}
                  />
                  <motion.div
                    role="dialog"
                    aria-modal
                    aria-labelledby="rename-thread-title"
                    className="relative z-[1] w-full max-w-md rounded-2xl border border-neutral-200 bg-white shadow-xl"
                    initial={{ opacity: 0, scale: 0.98, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98, y: 6 }}
                    transition={{ duration: 0.14, ease }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="border-b border-neutral-100 px-4 py-3">
                      <h2 id="rename-thread-title" className="text-sm font-semibold text-neutral-900">
                        Rename conversation
                      </h2>
                      <p className="mt-1 text-xs text-neutral-500">Choose a short title you&apos;ll recognize later.</p>
                    </div>
                    <div className="px-4 py-3">
                      <label htmlFor="rename-thread-input" className="sr-only">
                        Conversation title
                      </label>
                      <input
                        id="rename-thread-input"
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        maxLength={256}
                        disabled={renameBusy}
                        className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-900 outline-none ring-0 placeholder:text-neutral-400 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-400/25"
                        placeholder="Title"
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void submitRename();
                          if (e.key === 'Escape') !renameBusy && setRenameTarget(null);
                        }}
                      />
                      {renameError ? (
                        <p className="mt-2 text-xs text-red-700" role="alert">
                          {renameError}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex justify-end gap-2 border-t border-neutral-100 px-4 py-3">
                      <button
                        type="button"
                        disabled={renameBusy}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
                        onClick={() => setRenameTarget(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={renameBusy || !renameDraft.trim()}
                        className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-40"
                        onClick={() => void submitRename()}
                      >
                        {renameBusy ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </motion.div>
                </motion.div>
              ) : null}
              {deleteTarget ? (
                <motion.div
                  key="delete-modal"
                  className="fixed inset-0 z-[260] flex items-center justify-center p-4"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12, ease }}
                >
                  <button
                    type="button"
                    className="absolute inset-0 bg-black/45"
                    aria-label="Close"
                    onClick={() => !deleteBusy && setDeleteTarget(null)}
                  />
                  <motion.div
                    role="dialog"
                    aria-modal
                    aria-labelledby="delete-thread-title"
                    className="relative z-[1] w-full max-w-md rounded-2xl border border-neutral-200 bg-white shadow-xl"
                    initial={{ opacity: 0, scale: 0.98, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98, y: 6 }}
                    transition={{ duration: 0.14, ease }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="border-b border-neutral-100 px-4 py-3">
                      <h2 id="delete-thread-title" className="text-sm font-semibold text-neutral-900">
                        Delete conversation?
                      </h2>
                      <p className="mt-2 text-xs leading-relaxed text-neutral-600">
                        This removes{' '}
                        <span className="font-medium text-neutral-900">
                          &ldquo;{deleteTarget.title?.trim() || 'New chat'}&rdquo;
                        </span>{' '}
                        and its messages. You can&apos;t undo this.
                      </p>
                    </div>
                    {deleteError ? (
                      <p className="border-b border-neutral-100 px-4 py-2 text-xs text-red-700" role="alert">
                        {deleteError}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2 px-4 py-3">
                      <button
                        type="button"
                        disabled={deleteBusy}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
                        onClick={() => setDeleteTarget(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={deleteBusy}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40"
                        onClick={() => void submitDelete()}
                      >
                        {deleteBusy ? 'Deleting…' : 'Delete'}
                      </button>
                    </div>
                  </motion.div>
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body
          )
        : null}
    </>
  );
}

export function AgentConversationMenu(props: MenuPanelProps) {
  return <AgentConversationMenuPanelInner {...props} />;
}
