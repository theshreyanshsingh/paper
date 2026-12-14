'use client';

import type { WorkspaceTeamMember, WorkspaceTeamSnapshot } from '@/lib/workspace-api';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';

type Tab = 'teammates' | 'advanced';

function roleBadge(role: string): { label: string; className: string } {
  if (role === 'owner' || role === 'admin') {
    return { label: 'ADMIN', className: 'bg-sky-100 text-sky-800' };
  }
  if (role === 'viewer') {
    return { label: 'VIEWER', className: 'bg-neutral-100 text-neutral-600' };
  }
  return { label: 'MEMBER', className: 'bg-neutral-100 text-neutral-700' };
}

function parseEmailList(raw: string): string[] {
  const parts = raw
    .split(/[\s,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(parts)];
}

const TeammateRow = memo(function TeammateRow({
  member,
  workspaceId,
  currentUserId,
  isAdmin,
  onChanged,
}: {
  member: WorkspaceTeamMember;
  workspaceId: string;
  currentUserId: string;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const badge = roleBadge(member.role);
  const initial = (member.name?.trim() || member.email).charAt(0).toUpperCase();
  const title = member.name?.trim() || member.email;
  const isSelf = member.userId === currentUserId;
  const isOwner = member.role === 'owner';
  const canManage = isAdmin && !isSelf && !isOwner;

  const onRoleChange = useCallback(
    async (e: React.ChangeEvent<HTMLSelectElement>) => {
      const role = e.target.value as 'admin' | 'member' | 'viewer';
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/team/members/${encodeURIComponent(member.userId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ role }),
        }
      );
      if (res.ok) onChanged();
      else {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        alert(j.error ?? 'Could not update role');
      }
    },
    [workspaceId, member.userId, onChanged]
  );

  const onRemove = useCallback(async () => {
    if (!confirm(`Remove ${member.email} from this workspace?`)) return;
    const res = await fetch(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/team/members/${encodeURIComponent(member.userId)}`,
      { method: 'DELETE', credentials: 'same-origin' }
    );
    if (res.ok) onChanged();
    else {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      alert(j.error ?? 'Could not remove teammate');
    }
  }, [workspaceId, member.userId, member.email, onChanged]);

  return (
    <div className="flex items-start gap-3 rounded-md px-2 py-2 transition hover:bg-neutral-100">
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-800 text-[11px] font-semibold text-white">
        {initial}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-neutral-900">{title}</span>
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${badge.className}`}>
            {badge.label}
          </span>
        </div>
        <p className="mt-0.5 truncate text-xs text-neutral-500">{member.email}</p>
      </div>
      {canManage ? (
        <div className="flex shrink-0 items-center gap-1">
          <select
            aria-label={`Role for ${member.email}`}
            value={member.role === 'owner' ? 'admin' : member.role}
            onChange={(e) => void onRoleChange(e)}
            className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 outline-none"
          >
            <option value="admin">Admin</option>
            <option value="member">Member</option>
            <option value="viewer">Viewer</option>
          </select>
          <button
            type="button"
            onClick={() => void onRemove()}
            className="rounded-md px-2 py-1 text-xs font-medium text-red-700 transition hover:bg-red-50"
          >
            Remove
          </button>
        </div>
      ) : null}
    </div>
  );
});

function InviteModal(props: {
  open: boolean;
  workspaceId: string;
  inviteRole: 'admin' | 'member' | 'viewer';
  showRoleSelect: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const { open, workspaceId, inviteRole, showRoleSelect, onClose, onSent } = props;
  const [text, setText] = useState('');
  const [role, setRole] = useState(inviteRole);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setText('');
      setMsg(null);
      setRole(inviteRole);
    }
  }, [open, inviteRole]);

  if (!open) return null;

  const effectiveRole = showRoleSelect ? role : 'member';

  const send = async () => {
    const emails = parseEmailList(text);
    if (emails.length === 0) {
      setMsg('Enter at least one email address.');
      return;
    }
    setBusy(true);
    setMsg(null);
    const failed: Array<{ email: string; error: string }> = [];
    let sent = 0;
    try {
      for (const email of emails) {
        try {
          const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/team/invite`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ email, role: effectiveRole }),
          });
          const data = (await res.json().catch(() => ({}))) as { error?: unknown };
          if (res.ok) {
            sent += 1;
          } else {
            failed.push({
              email,
              error: typeof data.error === 'string' && data.error ? data.error : `Invite failed (${res.status}).`,
            });
          }
        } catch {
          failed.push({ email, error: 'Network error. Try again.' });
        }
      }
      if (sent > 0) onSent();
      if (failed.length === 0) {
        setText('');
        setRole(inviteRole);
        setMsg(null);
        onClose();
        return;
      }
      // Keep the modal open with only the failed addresses so they can be fixed and resent.
      setText(failed.map((f) => f.email).join('\n'));
      setMsg(
        [
          ...(sent > 0 ? [`Sent ${sent} invite${sent === 1 ? '' : 's'}.`] : []),
          `Could not invite ${failed.length === 1 ? 'this address' : 'these addresses'}:`,
          ...failed.map((f) => `${f.email}: ${f.error}`),
        ].join('\n')
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-neutral-950/40 p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-modal-title"
        className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-4 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="invite-modal-title" className="text-sm font-semibold text-neutral-900">
          Invite teammates
        </h2>
        <p className="mt-1 text-xs text-neutral-500">Add one or more emails (comma, space, or newline separated).</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          placeholder="colleague@company.com, other@company.com"
          className="mt-3 w-full rounded-md border border-neutral-200 px-2 py-2 text-xs text-neutral-900 outline-none focus:border-neutral-300"
        />
        {showRoleSelect ? (
          <label className="mt-3 block text-xs font-medium text-neutral-700">
            Role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as 'admin' | 'member' | 'viewer')}
              className="mt-1 w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs"
            >
              <option value="member">Member</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        ) : null}
        {msg ? (
          <pre className="mt-3 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-md bg-neutral-50 px-2 py-1 text-[11px] text-neutral-700">
            {msg}
          </pre>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-800"
          >
            Close
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void send()}
            className="rounded-md bg-neutral-900 px-2 py-1 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {busy ? 'Sending…' : 'Send invites'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function TeamsPageClient(props: { workspaceId: string; initialSnapshot: WorkspaceTeamSnapshot }) {
  const { workspaceId, initialSnapshot } = props;
  const [tab, setTab] = useState<Tab>('teammates');
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [search, setSearch] = useState('');
  const [policyBusy, setPolicyBusy] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [defaultInviteRole, setDefaultInviteRole] = useState<'admin' | 'member' | 'viewer'>('member');

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/team`, { credentials: 'same-origin' });
    if (!res.ok) return;
    const data = (await res.json()) as WorkspaceTeamSnapshot;
    setSnapshot(data);
  }, [workspaceId]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return snapshot.members;
    return snapshot.members.filter(
      (m) =>
        m.email.toLowerCase().includes(q) ||
        (m.name?.toLowerCase().includes(q) ?? false)
    );
  }, [snapshot.members, search]);

  const canInvite = useMemo(() => {
    const r = snapshot.currentUserRole;
    if (r === 'owner' || r === 'admin') return true;
    return snapshot.membersCanInvite && r === 'member';
  }, [snapshot.currentUserRole, snapshot.membersCanInvite]);

  const isAdmin = snapshot.currentUserRole === 'owner' || snapshot.currentUserRole === 'admin';

  const onTogglePolicy = useCallback(
    async (next: boolean) => {
      if (!isAdmin) return;
      setPolicyBusy(true);
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/policies`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ membersCanInvite: next }),
        });
        if (res.ok) {
          setSnapshot((s) => ({ ...s, membersCanInvite: next }));
        }
      } finally {
        setPolicyBusy(false);
      }
    },
    [isAdmin, workspaceId]
  );

  const revokeInvite = useCallback(
    async (inviteId: string) => {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/team/invites/${encodeURIComponent(inviteId)}`,
        { method: 'DELETE', credentials: 'same-origin' }
      );
      if (res.ok) await refresh();
      else {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        alert(j.error ?? 'Could not revoke');
      }
    },
    [workspaceId, refresh]
  );

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col px-4 pb-8 pt-5 sm:px-6 sm:pt-6 lg:px-8">
      <div className="mb-6 flex shrink-0 flex-wrap items-center justify-start gap-1 sm:gap-1.5">
        <button
          type="button"
          onClick={() => setTab('teammates')}
          className={`rounded-md px-2 py-1 text-xs font-medium transition ${
            tab === 'teammates' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          {snapshot.members.length} Teammate{snapshot.members.length === 1 ? '' : 's'}
        </button>
        <button
          type="button"
          onClick={() => setTab('advanced')}
          className={`rounded-md px-2 py-1 text-xs font-medium transition ${
            tab === 'advanced' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          Advanced settings
        </button>
      </div>

      {tab === 'teammates' ? (
        <>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
            <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1">
              <svg className="h-3.5 w-3.5 shrink-0 text-neutral-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="M21 21l-4.35-4.35" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search teammates"
                className="min-w-0 flex-1 border-0 bg-transparent py-0 text-xs leading-tight text-neutral-900 outline-none placeholder:text-neutral-400"
              />
            </label>
            {canInvite ? (
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="inline-flex shrink-0 items-center justify-center gap-1 rounded-md bg-neutral-900 px-2 py-1 text-xs font-semibold text-white hover:bg-neutral-800"
              >
                <span aria-hidden>+</span> Invite teammate
              </button>
            ) : null}
          </div>

          <p className="mt-4 shrink-0 text-xs font-medium text-neutral-800">
            All teammates ({filteredMembers.length})
          </p>

          <div className="paper-scrollbar-hidden mt-2 min-h-0 flex-1 overflow-y-auto scroll-smooth">
            <div className="space-y-4 pb-2">
              <div className="space-y-0">
                {filteredMembers.length === 0 ? (
                  <p className="py-6 text-center text-xs text-neutral-500">No matches.</p>
                ) : (
                  filteredMembers.map((m) => (
                    <TeammateRow
                      key={m.userId}
                      member={m}
                      workspaceId={workspaceId}
                      currentUserId={snapshot.currentUserId}
                      isAdmin={isAdmin}
                      onChanged={refresh}
                    />
                  ))
                )}
              </div>

              {snapshot.pendingInvites.length > 0 ? (
                <div className="pt-2">
                  <p className="text-xs font-medium text-neutral-800">Pending invites</p>
                  <ul className="mt-2 space-y-1">
                    {snapshot.pendingInvites.map((i) => (
                      <li
                        key={i.id}
                        className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100"
                      >
                        <span>
                          {i.email} <span className="text-neutral-400">· {i.role}</span>
                        </span>
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={() => void revokeInvite(i.id)}
                            className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                          >
                            Revoke
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <div className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto scroll-smooth">
          <div className="space-y-4 pb-2">
            {isAdmin ? (
              <div className="group py-2">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <span
                      className="mt-0.5 shrink-0 text-neutral-400 transition-transform duration-200 ease-out group-hover:scale-110 group-hover:text-neutral-600"
                      aria-hidden
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      </svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-neutral-900">Default role for new invitations</p>
                      <p className="mt-1 text-[11px] text-neutral-500">
                        Used when you open the invite modal from the Teammates tab.
                      </p>
                    </div>
                  </div>
                  <select
                    aria-label="Default role for new invitations"
                    value={defaultInviteRole}
                    onChange={(e) => setDefaultInviteRole(e.target.value as 'admin' | 'member' | 'viewer')}
                    className="shrink-0 rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium text-neutral-900 outline-none"
                  >
                    <option value="member">Member</option>
                    <option value="viewer">Viewer</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>
            ) : null}

            <div className="group py-2">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <span
                    className="mt-0.5 shrink-0 text-neutral-400 transition-transform duration-200 ease-out group-hover:scale-110 group-hover:text-neutral-600"
                    aria-hidden
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" strokeLinecap="round" />
                      <circle cx="9" cy="7" r="4" />
                      <path d="M22 11V9a2 2 0 00-2-2h-1M16 11V7a2 2 0 012-2h1" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-neutral-900">Allow non-admin teammates to invite users</p>
                    <p className="mt-0.5 text-[11px] text-neutral-500">
                      Non-admin teammates can send workspace invitations as members.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={snapshot.membersCanInvite}
                  disabled={!isAdmin || policyBusy}
                  onClick={() => void onTogglePolicy(!snapshot.membersCanInvite)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                    snapshot.membersCanInvite ? 'bg-neutral-900' : 'bg-neutral-200'
                  } ${!isAdmin ? 'cursor-not-allowed opacity-50' : ''}`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                      snapshot.membersCanInvite ? 'left-5' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
              {!isAdmin ? (
                <p className="mt-2 text-[11px] text-neutral-500">Only workspace admins can change this setting.</p>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <InviteModal
        open={inviteOpen}
        workspaceId={workspaceId}
        inviteRole={defaultInviteRole}
        showRoleSelect={isAdmin}
        onClose={() => setInviteOpen(false)}
        onSent={refresh}
      />
    </div>
  );
}
