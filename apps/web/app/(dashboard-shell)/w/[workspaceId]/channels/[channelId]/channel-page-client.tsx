'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChannelManageMenu } from '@/components/dashboard/channel-manage-menu';
import type { WorkspaceChannelMember, WorkspaceTeamMember } from '@/lib/workspace-api';

const ease: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

type ChatMessage = {
  id: string;
  userId: string;
  body: string;
  createdAt: number;
  author: { email: string; name: string | null };
};

type Props = {
  workspaceId: string;
  channelId: string;
  currentUserEmail: string;
  initialChannel: { name: string; slug: string; createdAt: number };
  initialMembers: WorkspaceChannelMember[];
};

function formatTime(ts: number) {
  return new Date(ts * 1000).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function groupMessageShowAuthor(prev: ChatMessage | undefined, cur: ChatMessage): boolean {
  if (!prev) return true;
  if (prev.userId !== cur.userId) return true;
  return cur.createdAt - prev.createdAt > 300;
}

export function ChannelPageClient({
  workspaceId,
  channelId,
  currentUserEmail,
  initialChannel,
  initialMembers,
}: Props) {
  const me = currentUserEmail.trim().toLowerCase();
  const [members, setMembers] = useState<WorkspaceChannelMember[]>(initialMembers);
  const [displayChannelName, setDisplayChannelName] = useState(initialChannel.name);
  const [team, setTeam] = useState<WorkspaceTeamMember[] | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedInviteIds, setSelectedInviteIds] = useState<Set<string>>(() => new Set());
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteErr, setInviteErr] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');

  const listRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);

  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages`;

  const loadLatest = useCallback(async () => {
    setLoadErr(null);
    const r = await fetch(`${base}?limit=80`);
    if (!r.ok) {
      setLoadErr('Could not load messages.');
      return;
    }
    const d: { messages?: ChatMessage[]; hasMore?: boolean } = await r.json();
    setMessages(d.messages ?? []);
    setHasMore(Boolean(d.hasMore));
    nearBottomRef.current = true;
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, [base]);

  const loadOlder = useCallback(async () => {
    if (!messages.length || !hasMore) return;
    const oldest = messages[0];
    const el = listRef.current;
    const prevH = el?.scrollHeight ?? 0;
    const r = await fetch(`${base}?limit=40&before=${encodeURIComponent(String(oldest.createdAt))}`);
    if (!r.ok) return;
    const d: { messages?: ChatMessage[]; hasMore?: boolean } = await r.json();
    const older = d.messages ?? [];
    if (older.length === 0) {
      setHasMore(false);
      return;
    }
    setMessages((m) => [...older, ...m]);
    setHasMore(Boolean(d.hasMore));
    requestAnimationFrame(() => {
      if (el) {
        el.scrollTop = el.scrollHeight - prevH;
      }
    });
  }, [base, hasMore, messages]);

  useEffect(() => {
    void loadLatest();
  }, [loadLatest]);

  useEffect(() => {
    const t = window.setInterval(() => {
      void (async () => {
        if (!nearBottomRef.current) {
          return;
        }
        const r = await fetch(`${base}?limit=80`);
        if (!r.ok) {
          return;
        }
        const d: { messages?: ChatMessage[]; hasMore?: boolean } = await r.json();
        const next = d.messages ?? [];
        setHasMore(Boolean(d.hasMore));
        setMessages(next);
        requestAnimationFrame(() => {
          const el = listRef.current;
          if (el) {
            el.scrollTop = el.scrollHeight;
          }
        });
      })();
    }, 4000);
    return () => window.clearInterval(t);
  }, [base]);

  const onScrollList = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      nearBottomRef.current = dist < 120;
      if (el.scrollTop < 48 && hasMore) {
        void loadOlder();
      }
    },
    [hasMore, loadOlder]
  );

  const send = useCallback(async () => {
    const t = draft.replace(/\r\n/g, '\n').trim();
    if (!t || sending) return;
    setSending(true);
    try {
      const r = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: t }),
      });
      if (!r.ok) {
        return;
      }
      const d: { message?: ChatMessage } = await r.json();
      if (d.message) {
        setMessages((m) => {
          if (m.some((x) => x.id === d.message!.id)) {
            return m;
          }
          return [...m, d.message!].sort((a, b) => a.createdAt - b.createdAt);
        });
        setDraft('');
        nearBottomRef.current = true;
        requestAnimationFrame(() => {
          const el = listRef.current;
          if (el) {
            el.scrollTop = el.scrollHeight;
          }
        });
      }
    } finally {
      setSending(false);
    }
  }, [base, draft, sending]);

  const teamCandidates = useMemo(() => {
    const inChannel = new Set(members.map((m) => m.userId));
    return (team?.filter((m) => !inChannel.has(m.userId)) ?? [])
      .map((m) => ({
        id: m.userId,
        label: m.name?.trim() || m.email,
        email: m.email,
      }))
      .sort((a, b) => a.label.localeCompare(b.label) || a.email.localeCompare(b.email));
  }, [team, members]);

  const loadTeam = useCallback(() => {
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/team`)
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (d: { members?: WorkspaceTeamMember[] } | null) => {
          if (d?.members) {
            setTeam(d.members);
          }
        },
        () => {
          // ignore
        }
      );
  }, [workspaceId]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const refreshChannel = useCallback(() => {
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { members?: WorkspaceChannelMember[] } | null) => {
        if (d?.members) {
          setMembers(d.members);
        }
      });
  }, [channelId, workspaceId]);

  const toggleInvite = useCallback((id: string) => {
    setSelectedInviteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const inviteSelectedMembers = useCallback(() => {
    const ids = [...selectedInviteIds];
    if (ids.length === 0) return;
    setInviteBusy(true);
    setInviteErr(null);
    const membersUrl = `/api/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/members`;

    void (async () => {
      try {
        const outcomes = await Promise.allSettled(
          ids.map((targetUserId) =>
            fetch(membersUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetUserId }),
            }).then(async (r) => {
              if (!r.ok) {
                const b: unknown = await r.json().catch(() => ({}));
                const msg =
                  typeof b === 'object' && b && 'error' in b
                    ? String((b as { error: unknown }).error)
                    : `Request failed (${r.status})`;
                throw new Error(msg);
              }
            })
          )
        );
        const failed = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
        const okCount = outcomes.length - failed.length;

        if (okCount > 0) {
          refreshChannel();
        }

        if (failed.length === 0) {
          setInviteErr(null);
          setAddOpen(false);
          setSelectedInviteIds(new Set());
        } else if (okCount === 0) {
          const r0 = failed[0]?.reason;
          setInviteErr(r0 instanceof Error ? r0.message : 'Could not invite. Try again.');
        } else {
          setInviteErr(
            `${failed.length} could not be added; ${okCount} added.`
          );
          setAddOpen(false);
          setSelectedInviteIds(new Set());
        }
      } catch {
        setInviteErr('Network error.');
      } finally {
        setInviteBusy(false);
      }
    })();
  }, [channelId, refreshChannel, selectedInviteIds, workspaceId]);

  const createdLabel = new Date(initialChannel.createdAt * 1000).toLocaleDateString(undefined, {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-white">
      <div className="shrink-0 px-4 pt-5 sm:px-6 sm:pt-6 lg:px-8">
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
          <p className="min-w-0 text-xs text-neutral-600">
            <span className="font-medium text-neutral-900">{members.length}</span>
            <span> member{members.length === 1 ? '' : 's'}</span>
            <span className="text-neutral-300"> · </span>
            <span>Created {createdLabel}</span>
          </p>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {team && teamCandidates.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setAddOpen(true);
                  setInviteErr(null);
                  setSelectedInviteIds(new Set());
                }}
                className="shrink-0 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-800 transition hover:bg-neutral-50"
              >
                Invite to channel
              </button>
            ) : null}
            <ChannelManageMenu
              workspaceId={workspaceId}
              channelId={channelId}
              channelName={displayChannelName}
              onRenamed={(name) => setDisplayChannelName(name)}
            />
          </div>
        </div>
      </div>

      <div
        ref={listRef}
        onScroll={onScrollList}
        className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto bg-white px-4 sm:px-6 lg:px-8"
      >
        {loadErr ? <p className="py-4 text-center text-xs text-red-600">{loadErr}</p> : null}
        {hasMore ? (
          <p className="pt-1 text-center text-[10px] text-neutral-400">Scroll up for older messages</p>
        ) : null}
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-1 pb-4 pt-3">
          {messages.length === 0 && !loadErr ? (
            <p className="py-12 text-center text-sm text-neutral-500">No messages yet. Say hello below.</p>
          ) : null}
          {messages.map((msg, i) => {
            const prev = i > 0 ? messages[i - 1] : undefined;
            const showHeader = groupMessageShowAuthor(prev, msg);
            const isSelf = msg.author.email.trim().toLowerCase() === me;
            const displayName = msg.author.name?.trim() || (msg.author.email.split('@')[0] ?? 'Member');
            return (
              <motion.div
                key={msg.id}
                layout
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease }}
                className={`flex w-full min-w-0 gap-2 ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}
              >
                {showHeader ? (
                  <div
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold ${
                      isSelf ? 'bg-neutral-800 text-white' : 'bg-neutral-200 text-neutral-800'
                    }`}
                    aria-hidden
                  >
                    {(msg.author.name?.trim()?.[0] ?? msg.author.email[0] ?? '?').toUpperCase()}
                  </div>
                ) : (
                  <div className="w-7 shrink-0" aria-hidden />
                )}
                <div
                  className={`min-w-0 max-w-[min(100%,36rem)] flex-1 ${isSelf ? 'text-right' : 'text-left'}`}
                >
                  {showHeader ? (
                    <div
                      className={`mb-1 flex w-full min-w-0 items-baseline gap-2 ${
                        isSelf ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      <span className="min-w-0 truncate text-xs font-semibold text-neutral-900">{displayName}</span>
                      <time
                        className="shrink-0 text-[10px] tabular-nums text-neutral-400"
                        dateTime={new Date(msg.createdAt * 1000).toISOString()}
                        title={new Date(msg.createdAt * 1000).toLocaleString()}
                      >
                        {formatTime(msg.createdAt)}
                      </time>
                    </div>
                  ) : (
                    <div className={`mb-0.5 ${isSelf ? 'text-right' : 'text-left'}`}>
                      <time
                        className="text-[10px] tabular-nums text-neutral-400"
                        dateTime={new Date(msg.createdAt * 1000).toISOString()}
                      >
                        {formatTime(msg.createdAt)}
                      </time>
                    </div>
                  )}
                  <div
                    className={`inline-block max-w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-left text-sm leading-relaxed text-neutral-900 ${
                      isSelf ? 'text-left' : 'text-left'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      <div className="shrink-0 bg-white px-4 pb-5 pt-2 sm:px-6 sm:pb-6 lg:px-8">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-1.5">
          <div className="flex items-end gap-2">
            <label htmlFor="channel-composer" className="sr-only">
              Message in {displayChannelName}
            </label>
            <textarea
              id="channel-composer"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              placeholder="Write a message… Mention @paper to ask the AI."
              className="paper-scrollbar-hidden max-h-32 min-h-[2.5rem] min-w-0 flex-1 resize-none rounded-md border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-900 outline-none ring-0 placeholder:text-neutral-400 focus:border-neutral-300"
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={!draft.trim() || sending}
              className="shrink-0 rounded-md border border-neutral-200 bg-neutral-900 px-2 py-1 text-xs font-medium text-white transition enabled:hover:bg-neutral-800 disabled:opacity-40"
            >
              {sending ? '…' : 'Send'}
            </button>
          </div>
          <p className="text-[10px] text-neutral-400">Only invited people can read and post in this channel.</p>
        </div>
      </div>

      <AnimatePresence>
        {addOpen ? (
          <motion.div
            className="fixed inset-0 z-[300] flex items-end justify-center bg-black/25 p-4 sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseDown={(e) => e.target === e.currentTarget && setAddOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal
              className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-lg"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
            >
              <div className="border-b border-neutral-100 px-4 py-3">
                <h2 className="text-sm font-semibold text-neutral-900">Invite to channel</h2>
                <p className="mt-0.5 text-xs text-neutral-500">
                  Select one or more people on your team. They are not added to this channel until you
                  confirm.
                </p>
              </div>
              <div className="px-4 py-3">
                <fieldset className="min-w-0">
                  <legend className="text-xs font-medium text-neutral-700">Team members</legend>
                  {teamCandidates.length === 0 ? (
                    <p className="mt-2 text-xs text-neutral-500">No one else to invite from your team.</p>
                  ) : (
                    <div
                      className="paper-scrollbar-hidden mt-2 max-h-60 min-h-0 overflow-y-auto overflow-x-hidden rounded-md border border-neutral-200 bg-white"
                      role="listbox"
                      aria-label="Select team members to invite"
                      aria-multiselectable
                    >
                      {teamCandidates.map((c) => {
                        const checked = selectedInviteIds.has(c.id);
                        return (
                          <label
                            key={c.id}
                            className="flex cursor-pointer items-start gap-2.5 border-b border-neutral-100 px-2 py-2.5 last:border-b-0 hover:bg-neutral-50"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleInvite(c.id)}
                              className="mt-0.5 size-3.5 shrink-0 rounded border-neutral-300 text-neutral-900 accent-neutral-900"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm text-neutral-900">{c.label}</span>
                              <span className="mt-0.5 block text-xs text-neutral-500">{c.email}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </fieldset>
                {selectedInviteIds.size > 0 ? (
                  <p className="mt-2 text-[10px] text-neutral-500">
                    {selectedInviteIds.size} selected
                  </p>
                ) : null}
                {inviteErr ? <p className="mt-2 text-xs text-red-600">{inviteErr}</p> : null}
              </div>
              <div className="flex justify-end gap-2 border-t border-neutral-100 px-4 py-3">
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen(false);
                    setSelectedInviteIds(new Set());
                    setInviteErr(null);
                  }}
                  className="rounded-md px-2 py-1 text-xs text-neutral-600"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedInviteIds.size === 0 || inviteBusy}
                  onClick={inviteSelectedMembers}
                  className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium"
                >
                  {inviteBusy ? 'Inviting…' : 'Invite'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
