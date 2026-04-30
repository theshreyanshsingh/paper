'use client';

import Link from 'next/link';
import { ChannelManageMenu } from '@/components/dashboard/channel-manage-menu';
import type { WorkspaceChannelListItem } from '@/lib/workspace-api';

function ChannelLink({
  href,
  label,
  compact,
  active,
  onClick,
}: {
  href: string;
  label: string;
  compact: boolean;
  active: boolean;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href}
      title={compact ? label : undefined}
      onClick={onClick}
      className={
        compact
          ? `flex h-8 w-8 items-center justify-center rounded-md px-2 py-1 text-xs transition ${
              active
                ? 'bg-neutral-100 font-medium text-neutral-900'
                : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900'
            }`
          : active
            ? 'flex w-full items-center gap-2 rounded-md bg-neutral-100 px-2 py-1 text-left text-xs font-medium text-neutral-900 transition'
            : 'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900'
      }
    >
      <span className="font-mono text-[11px] text-neutral-400">#</span>
      <span className={compact ? 'sr-only' : 'truncate'}>{label}</span>
    </Link>
  );
}

export function SidebarChannelsSection({
  isCompact,
  workspaceId,
  channelParam,
  channels,
  channelLoadError,
  onCreateChannelClick,
  onCloseMobileSidebar,
}: {
  isCompact: boolean;
  workspaceId: string;
  channelParam: string | null;
  channels: WorkspaceChannelListItem[];
  channelLoadError: boolean;
  onCreateChannelClick: () => void;
  onCloseMobileSidebar: () => void;
}) {
  return (
    <div>
      <div
        className={
          isCompact
            ? 'mb-0 flex w-full items-center justify-center'
            : 'mb-0 flex w-full min-w-0 items-center justify-between gap-2 pl-2 pr-1.5'
        }
      >
        <p
          className={`text-[11px] font-medium uppercase tracking-[0.18em] text-neutral-400 ${
            isCompact ? 'sr-only' : ''
          }`}
        >
          Channels
        </p>
        <button
          type="button"
          onClick={() => {
            onCreateChannelClick();
            onCloseMobileSidebar();
          }}
          className={`inline-flex shrink-0 items-center justify-center rounded-md text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900 ${
            isCompact ? 'size-8' : 'size-6'
          }`}
          aria-label="Create channel"
          title="Create channel"
        >
          <svg
            className="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
      <div className={isCompact ? 'flex flex-col items-center space-y-1' : 'mt-2 space-y-1'}>
        {channels.length === 0 && !channelLoadError && !isCompact ? (
          <p className="px-2 text-[11px] leading-snug text-neutral-400">No channels yet. Use + to create one.</p>
        ) : null}
        {channelLoadError && !isCompact ? (
          <p className="px-2 text-[11px] text-neutral-400">Could not load channels.</p>
        ) : null}
        {channels.map((ch) => {
          const href = `/w/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(ch.id)}`;
          const active = channelParam != null ? ch.id === channelParam : false;
          if (isCompact) {
            return (
              <ChannelLink
                key={ch.id}
                href={href}
                label={ch.name}
                compact
                active={active}
                onClick={onCloseMobileSidebar}
              />
            );
          }
          return (
            <div
              key={ch.id}
              className={
                active
                  ? 'group flex w-full min-w-0 max-w-full items-center overflow-visible rounded-md bg-neutral-100'
                  : 'group flex w-full min-w-0 max-w-full items-center overflow-visible rounded-md text-neutral-500 transition hover:bg-neutral-100'
              }
            >
              <Link
                href={href}
                onClick={onCloseMobileSidebar}
                className={
                  active
                    ? 'flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-xs font-medium text-neutral-900 transition'
                    : 'flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-xs transition group-hover:text-neutral-900'
                }
              >
                <span className="shrink-0 font-mono text-[11px] text-neutral-400">#</span>
                <span className="min-w-0 flex-1 truncate">{ch.name}</span>
              </Link>
              <ChannelManageMenu
                workspaceId={workspaceId}
                channelId={ch.id}
                channelName={ch.name}
                triggerVariant="sidebarRow"
                className="pr-0.5"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
