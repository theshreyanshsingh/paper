'use client';

import type { ComponentType, ReactNode, Ref } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ChannelManageMenu } from '@/components/dashboard/channel-manage-menu';
import { WorkspaceChannelMutationsProvider } from '@/components/dashboard/workspace-channel-mutations';
import { signOut } from 'next-auth/react';
import { CreateChannelModal } from '@/components/dashboard/create-channel-modal';
import { AutomationIcon } from '@/components/dashboard/icons/automation-icon';
import { FolderOpenIcon } from '@/components/dashboard/icons/folder-open-icon';
import { HouseIcon } from '@/components/dashboard/icons/house-icon';
import { IntegrationIcon } from '@/components/dashboard/icons/integration-icon';
import { SearchIcon } from '@/components/dashboard/icons/search-icon';
import type { SettingsGearIconHandle } from '@/components/dashboard/icons/settings-gear-icon';
import { SettingsGearIcon } from '@/components/dashboard/icons/settings-gear-icon';
import type { SignOutIconHandle } from '@/components/dashboard/icons/sign-out-icon';
import { SignOutIcon } from '@/components/dashboard/icons/sign-out-icon';
import { SparklesIcon } from '@/components/dashboard/icons/sparkles-icon';
import { UsersIcon } from '@/components/dashboard/icons/users-icon';
import type { WorkspaceChannelListItem } from '@/lib/workspace-api';
import { mktSerifTitle } from '@/lib/marketing';

type DashboardView =
  | 'dashboard'
  | 'meetings'
  | 'recording'
  | 'teams'
  | 'settings'
  | 'integrations'
  | 'automations'
  | 'channel';

type DashboardShellProps = {
  currentView?: DashboardView;
  workspaceId: string;
  email: string;
  /** Shown in avatar; falls back to email initial. */
  displayName?: string | null;
  children: ReactNode;
};

export type DashboardRecordingTopBar = {
  title: string;
  subtitle: string;
};

const SetDashboardRecordingTopBarContext = createContext<React.Dispatch<
  React.SetStateAction<DashboardRecordingTopBar | null>
> | null>(null);

function noOpSetRecordingTopBar(_: React.SetStateAction<DashboardRecordingTopBar | null>) {
  // Used when `DashboardShell` provider is missing; stable reference for effect deps.
}

/** Call from recording detail pages to show title + metadata in the shell header (beside search). */
export function useSetDashboardRecordingTopBar() {
  return useContext(SetDashboardRecordingTopBarContext) ?? noOpSetRecordingTopBar;
}

type AnimatedIconHandle = {
  startAnimation: () => void;
  stopAnimation: () => void;
};

type AnimatedIcon = ComponentType<{
  className?: string;
  size?: number;
  isAnimated?: boolean;
  ref?: Ref<AnimatedIconHandle>;
}>;

type NavItem = {
  label: string;
  href: string;
  icon: AnimatedIcon;
  active?: boolean;
};

const motionEase: [number, number, number, number] = [0.25, 0.1, 0.25, 1];

const shellVariants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.045,
      delayChildren: 0.03,
    },
  },
};

const riseVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.42, ease: motionEase },
  },
};

const SIDEBAR_COMPACT_KEY = 'paper:dashboardSidebarCompact';

function SidebarPanelIcon({ className = '', size = 18 }: { className?: string; size?: number }) {
  return (
    <span className={`inline-flex items-center justify-center ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <path d="M10 5v14" />
      </svg>
    </span>
  );
}

function SidebarLink({
  item,
  compact,
  onClick,
}: {
  item: NavItem;
  compact: boolean;
  onClick?: () => void;
}) {
  const Icon = item.icon;
  const iconRef = useRef<AnimatedIconHandle | null>(null);
  const startIcon = () => iconRef.current?.startAnimation();
  const stopIcon = () => iconRef.current?.stopAnimation();

  return (
    <Link
      href={item.href}
      title={compact ? item.label : undefined}
      onClick={onClick}
      onMouseEnter={startIcon}
      onMouseLeave={stopIcon}
      onFocus={startIcon}
      onBlur={stopIcon}
      className={
        compact
          ? `flex h-8 w-8 items-center justify-center rounded-md px-2 py-1 text-xs transition ${
              item.active
                ? 'bg-neutral-100 font-medium text-neutral-900'
                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
            }`
          : item.active
            ? 'flex items-center gap-2 rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium text-neutral-900 transition'
            : 'flex items-center gap-2 rounded-md px-2 py-1 text-xs text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-900'
      }
    >
      <Icon ref={iconRef} size={15} className={item.active ? 'text-neutral-900' : 'text-neutral-500'} />
      <span className={compact ? 'sr-only' : ''}>{item.label}</span>
    </Link>
  );
}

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

function PlanStatusRow({ compact, workspaceId: _ws }: { compact: boolean; workspaceId: string }) {
  return (
    <div
      className={
        compact
          ? 'flex w-full flex-col items-center gap-1.5 py-0.5'
          : 'flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left'
      }
    >
      <span
        className={`inline-flex min-w-0 items-center gap-1.5 text-xs text-neutral-600 ${compact ? 'flex-col' : ''}`}
        title="Free plan"
      >
        <svg
          className="h-3.5 w-3.5 shrink-0 text-sky-800"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 1.5" strokeLinecap="round" />
        </svg>
        <span className={compact ? 'max-w-[4.5rem] truncate text-center text-[10px] leading-tight' : 'truncate'}>
          {compact ? 'Free' : 'Free plan'}
        </span>
      </span>
      <Link
        href="/pricing"
        className={`shrink-0 font-medium text-sky-900 underline-offset-2 transition hover:underline ${compact ? 'text-[10px]' : 'text-xs'}`}
      >
        Upgrade
      </Link>
    </div>
  );
}

function resolveDashboardView(pathname: string, workspaceId: string): DashboardView {
  if (/\/w\/[^/]+\/recordings\//.test(pathname)) {
    return 'recording';
  }
  if (pathname.includes('/teams')) {
    return 'teams';
  }
  if (pathname.includes('/settings')) {
    return 'settings';
  }
  const w = `/w/${encodeURIComponent(workspaceId)}`;
  if (pathname === `${w}/integrations` || pathname.startsWith(`${w}/integrations/`)) {
    return 'integrations';
  }
  if (pathname === `${w}/automations` || pathname.startsWith(`${w}/automations/`)) {
    return 'automations';
  }
  if (pathname.startsWith(`${w}/channels/`)) {
    return 'channel';
  }
  if (pathname === w || pathname === `${w}/` || pathname.startsWith(`${w}/recordings`)) {
    return 'meetings';
  }
  if (pathname === '/dashboard' || pathname === '/dashboard/') {
    return 'dashboard';
  }
  if (pathname.startsWith('/w/')) {
    return 'meetings';
  }
  return 'dashboard';
}

export function DashboardShell({ currentView, workspaceId, email, displayName, children }: DashboardShellProps) {
  const pathname = usePathname();
  const params = useParams();
  const router = useRouter();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [brandHovered, setBrandHovered] = useState(false);
  const [recordingTopBar, setRecordingTopBar] = useState<DashboardRecordingTopBar | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [channels, setChannels] = useState<WorkspaceChannelListItem[]>([]);
  const [channelLoadError, setChannelLoadError] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const settingsMenuIconRef = useRef<SettingsGearIconHandle | null>(null);
  const signOutMenuIconRef = useRef<SignOutIconHandle | null>(null);
  const initial = (displayName?.trim()[0] ?? email.trim()[0] ?? '?').toUpperCase();

  const channelParam = typeof params?.channelId === 'string' ? params.channelId : null;
  const [channelHeaderTitle, setChannelHeaderTitle] = useState<string | null>(null);

  const channelMutations = useMemo(
    () => ({
      notifyRenamed: (id: string, name: string) => {
        setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, name } : c)));
        if (channelParam === id) {
          setChannelHeaderTitle(name);
        }
      },
      notifyDeleted: (id: string) => {
        setChannels((prev) => prev.filter((c) => c.id !== id));
        if (channelParam === id) {
          router.push(`/w/${encodeURIComponent(workspaceId)}`);
        }
      },
    }),
    [channelParam, router, workspaceId]
  );

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (accountMenuRef.current?.contains(e.target as Node)) return;
      setAccountMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(SIDEBAR_COMPACT_KEY);
      if (stored === 'false') setCompact(false);
      if (stored === 'true') setCompact(true);
    } catch {
      // Keep the compact default if storage is unavailable.
    }
  }, []);

  function setSidebarCompact(value: boolean) {
    setCompact(value);
    try {
      localStorage.setItem(SIDEBAR_COMPACT_KEY, String(value));
    } catch {
      // Ignore storage failures; the current interaction should still work.
    }
  }

  const resolvedView: DashboardView = currentView ?? resolveDashboardView(pathname, workspaceId);

  useEffect(() => {
    if (!channelParam) {
      setChannelHeaderTitle(null);
      return;
    }
    setChannelHeaderTitle(null);
    let cancelled = false;
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelParam)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { channel?: { name?: string } } | null) => {
        if (!cancelled && d?.channel?.name) {
          setChannelHeaderTitle(d.channel.name);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChannelHeaderTitle(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [channelParam, workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    setChannelLoadError(false);
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/channels`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { channels?: WorkspaceChannelListItem[] } | null) => {
        if (!cancelled && d?.channels) {
          setChannels(d.channels);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChannelLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, pathname]);

  const recordingBackHref = (() => {
    const m = pathname.match(/^\/w\/([^/]+)\/recordings\/[^/]+$/);
    return m ? `/w/${encodeURIComponent(m[1])}` : null;
  })();

  const primaryNav: NavItem[] = [
    { label: 'Home', href: '/dashboard', icon: HouseIcon, active: resolvedView === 'dashboard' },
    {
      label: 'Meetings',
      href: `/w/${workspaceId}`,
      icon: FolderOpenIcon,
      active: resolvedView === 'meetings' || resolvedView === 'recording',
    },
    {
      label: 'Integration',
      href: `/w/${workspaceId}/integrations`,
      icon: IntegrationIcon,
      active: resolvedView === 'integrations',
    },
    {
      label: 'Automations',
      href: `/w/${workspaceId}/automations`,
      icon: AutomationIcon,
      active: resolvedView === 'automations',
    },
  ];

  const bottomNav: NavItem[] = [
    { label: 'Teams', href: `/w/${workspaceId}/teams`, icon: UsersIcon, active: resolvedView === 'teams' },
  ];

  const onSettingsRoute = pathname.includes('/settings');
  const onTeamsRoute = pathname.includes('/teams');
  const navCompact = compact;

  const sidebar = (isMobile = false) => {
    const isCompact = !isMobile && navCompact;

    return (
      <div className="flex h-full flex-col overflow-hidden bg-white px-2 py-3">
        <div className={`flex items-center gap-2 ${isCompact ? 'justify-center' : 'justify-between'}`}>
          {isCompact ? (
            <button
              type="button"
              onClick={() => setSidebarCompact(false)}
              onMouseEnter={() => setBrandHovered(true)}
              onMouseLeave={() => setBrandHovered(false)}
              onFocus={() => setBrandHovered(true)}
              onBlur={() => setBrandHovered(false)}
              className={`${mktSerifTitle} inline-flex h-8 w-8 items-center justify-center rounded-md px-2 py-1 text-[22px] leading-none transition hover:bg-neutral-100`}
              aria-label="Expand sidebar"
            >
              {brandHovered ? <SidebarPanelIcon size={17} className="text-neutral-700" /> : 'P'}
            </button>
          ) : (
            <Link
              href="/dashboard"
              className={`${mktSerifTitle} inline-flex min-h-8 min-w-8 items-center justify-center rounded-md px-2 py-1 text-[30px] leading-none transition hover:bg-neutral-100`}
              aria-label="Paper dashboard"
            >
              Paper
            </Link>
          )}
          <button
            type="button"
            onClick={() => (isMobile ? setMobileSidebarOpen(false) : setSidebarCompact(!compact))}
            className={`inline-flex rounded-md px-2 py-1 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900 ${isCompact ? 'hidden' : ''}`}
            aria-label={isMobile ? 'Close sidebar' : compact ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <SidebarPanelIcon size={17} className={isMobile ? 'rotate-180' : ''} />
          </button>
        </div>

        {isCompact ? (
          <button
            type="button"
            onClick={() => setSidebarCompact(false)}
            className="mt-5 hidden justify-center rounded-md px-2 py-1 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
            aria-label="Expand sidebar"
            title="Expand"
          >
            <SidebarPanelIcon size={17} />
          </button>
        ) : null}

        <div className="mt-7 space-y-5">
          <nav className={isCompact ? 'flex flex-col items-center space-y-1' : 'space-y-1'}>
            {primaryNav.map((item) => (
              <SidebarLink
                key={item.label}
                item={item}
                compact={isCompact}
                onClick={() => setMobileSidebarOpen(false)}
              />
            ))}
          </nav>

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
                  setCreateChannelOpen(true);
                  setMobileSidebarOpen(false);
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
                const active =
                  channelParam != null
                    ? ch.id === channelParam
                    : false;
                if (isCompact) {
                  return (
                    <ChannelLink
                      key={ch.id}
                      href={href}
                      label={ch.name}
                      compact
                      active={active}
                      onClick={() => setMobileSidebarOpen(false)}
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
                      onClick={() => setMobileSidebarOpen(false)}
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
        </div>

        <div className={isCompact ? 'mt-auto flex flex-col items-center space-y-1 pt-6' : 'mt-auto space-y-1 pt-6'}>
          {bottomNav.map((item) => (
            <SidebarLink
              key={item.label}
              item={item}
              compact={isCompact}
              onClick={() => setMobileSidebarOpen(false)}
            />
          ))}
          <div className={isCompact ? 'w-full pt-1' : 'pt-0.5'}>
            <PlanStatusRow compact={isCompact} workspaceId={workspaceId} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <WorkspaceChannelMutationsProvider value={channelMutations}>
      <SetDashboardRecordingTopBarContext.Provider value={setRecordingTopBar}>
      <div className="h-dvh bg-white text-neutral-900">
      <div className="flex h-full min-h-0 flex-row">
        <motion.aside
          className="hidden h-full overflow-hidden border-r border-neutral-200 bg-white lg:block"
          initial={false}
          animate={{ width: navCompact ? 64 : 228 }}
          transition={{ duration: 0.1, ease: motionEase }}
        >
          {sidebar(false)}
        </motion.aside>

        <aside
          className={`h-full shrink-0 overflow-hidden bg-white transition-[width] duration-200 ease-out lg:hidden ${
            mobileSidebarOpen ? 'w-[min(84vw,290px)] border-r border-neutral-200' : 'w-0 border-r-0'
          }`}
          aria-hidden={!mobileSidebarOpen}
        >
          <div className="flex h-full w-[min(84vw,290px)] flex-col">{sidebar(true)}</div>
        </aside>

        <motion.main
          variants={shellVariants}
          initial="hidden"
          animate="visible"
          className="flex min-h-0 min-w-0 flex-1 flex-col bg-white"
        >
          <motion.header variants={riseVariants} className="relative z-20 shrink-0 overflow-visible bg-white px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex min-h-8 w-full flex-nowrap items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen((open) => !open)}
                className="inline-flex shrink-0 rounded-md border border-neutral-200 bg-white px-2 py-1 text-neutral-700 transition hover:bg-neutral-50 lg:hidden"
                aria-expanded={mobileSidebarOpen}
                aria-label={mobileSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              >
                <SidebarPanelIcon size={16} className="text-neutral-700" />
              </button>

              {onSettingsRoute ? (
                <h1 className={`${mktSerifTitle} shrink-0 text-xl leading-tight sm:text-2xl`}>Settings</h1>
              ) : onTeamsRoute ? (
                <h1 className={`${mktSerifTitle} shrink-0 text-xl leading-tight sm:text-2xl`}>Teams</h1>
              ) : resolvedView === 'integrations' ? (
                <h1 className={`${mktSerifTitle} shrink-0 text-xl leading-tight sm:text-2xl`}>Integration</h1>
              ) : resolvedView === 'automations' ? (
                <h1 className={`${mktSerifTitle} shrink-0 text-xl leading-tight sm:text-2xl`}>Automations</h1>
              ) : resolvedView === 'channel' ? (
                <h1
                  className={`${mktSerifTitle} min-w-0 max-w-[min(12rem,40vw)] shrink-0 truncate text-xl leading-tight sm:max-w-xs sm:text-2xl`}
                  title={channelHeaderTitle ?? undefined}
                >
                  {channelHeaderTitle ? `# ${channelHeaderTitle}` : 'Channel'}
                </h1>
              ) : resolvedView === 'meetings' ? (
                <h1 className={`${mktSerifTitle} shrink-0 text-xl leading-tight sm:text-2xl`}>Meetings</h1>
              ) : null}

              {recordingBackHref ? (
                <Link
                  href={recordingBackHref}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium leading-none text-neutral-500 transition hover:text-black"
                >
                  <svg
                    className="h-3.5 w-3.5 shrink-0 text-current"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="M15 6l-6 6 6 6" />
                  </svg>
                  Back to meetings
                </Link>
              ) : null}

              <div className="min-w-0 flex-1">
                {recordingTopBar ? (
                  <p
                    className="truncate text-xs text-neutral-900"
                    title={`${recordingTopBar.title} · ${recordingTopBar.subtitle}`}
                  >
                    <span className="font-semibold tracking-tight">{recordingTopBar.title}</span>
                    <span className="font-normal text-neutral-500"> · {recordingTopBar.subtitle}</span>
                  </p>
                ) : null}
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-2">
                {resolvedView !== 'recording' ? (
                  <label className="hidden max-w-[220px] min-w-0 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 sm:flex">
                    <SearchIcon size={13} className="shrink-0 text-neutral-400" />
                    <input
                      type="text"
                      placeholder="Search"
                      className="min-w-0 flex-1 border-0 bg-transparent px-0 py-0 text-xs leading-tight text-neutral-900 outline-none placeholder:text-neutral-400"
                    />
                  </label>
                ) : null}
                <div className="relative shrink-0" ref={accountMenuRef}>
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((o) => !o)}
                    aria-label="Account menu"
                    aria-haspopup="menu"
                    aria-expanded={accountMenuOpen}
                    title={email}
                    className="inline-flex size-6 items-center justify-center rounded-md border border-neutral-200 bg-white text-[10px] font-semibold text-neutral-700 transition hover:bg-neutral-50"
                  >
                    {initial}
                  </button>
                  <AnimatePresence>
                    {accountMenuOpen ? (
                      <motion.div
                        key="account-menu"
                        role="menu"
                        aria-labelledby="account-menu-title"
                        initial={{ opacity: 0, y: -6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.98 }}
                        transition={{ duration: 0.16, ease: motionEase }}
                        className="absolute right-0 top-full z-[200] mt-1.5 w-[min(18rem,calc(100vw-1.5rem))] origin-top-right overflow-hidden rounded-xl border border-neutral-200 bg-white py-1 shadow-lg"
                      >
                        <div className="border-b border-neutral-100 px-3 py-2.5">
                          <p id="account-menu-title" className="text-sm font-medium text-neutral-900">
                            Account
                          </p>
                          <p className="mt-0.5 truncate text-xs text-neutral-500" title={email}>
                            {email}
                          </p>
                        </div>
                        <div className="p-0.5" role="none">
                          <Link
                            role="menuitem"
                            href={`/w/${encodeURIComponent(workspaceId)}/settings`}
                            onClick={() => setAccountMenuOpen(false)}
                            onMouseEnter={() => settingsMenuIconRef.current?.startAnimation()}
                            onMouseLeave={() => settingsMenuIconRef.current?.stopAnimation()}
                            onFocus={() => settingsMenuIconRef.current?.startAnimation()}
                            onBlur={() => settingsMenuIconRef.current?.stopAnimation()}
                            className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-neutral-800 transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400/80 focus-visible:ring-offset-1"
                          >
                            <SettingsGearIcon
                              ref={settingsMenuIconRef}
                              size={14}
                              className="shrink-0 text-neutral-500"
                              isAnimated
                            />
                            <span>Settings</span>
                          </Link>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              void signOut({ callbackUrl: '/login' });
                            }}
                            onMouseEnter={() => signOutMenuIconRef.current?.startAnimation()}
                            onMouseLeave={() => signOutMenuIconRef.current?.stopAnimation()}
                            onFocus={() => signOutMenuIconRef.current?.startAnimation()}
                            onBlur={() => signOutMenuIconRef.current?.stopAnimation()}
                            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs text-neutral-800 transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400/80 focus-visible:ring-offset-1"
                          >
                            <SignOutIcon
                              ref={signOutMenuIconRef}
                              size={14}
                              className="shrink-0 text-neutral-500"
                              isAnimated
                            />
                            <span>Sign out</span>
                          </button>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              </div>
            </div>
          </motion.header>

          <div className="paper-scrollbar-hidden flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scroll-smooth bg-white">
            {children}
          </div>
        </motion.main>
      </div>
    </div>
      <CreateChannelModal
        open={createChannelOpen}
        workspaceId={workspaceId}
        onClose={() => setCreateChannelOpen(false)}
        onCreated={(ch) => {
          setChannels((prev) => {
            const next = [
              ...prev.filter((c) => c.id !== ch.id),
              { id: ch.id, slug: ch.slug, name: ch.name, createdAt: ch.createdAt },
            ];
            next.sort((a, b) => a.name.localeCompare(b.name));
            return next;
          });
        }}
      />
      </SetDashboardRecordingTopBarContext.Provider>
    </WorkspaceChannelMutationsProvider>
  );
}

export function DashboardHome() {
  const promptSuggestions = [
    'Summarize the last meeting in one clear update.',
    'Pull out every follow-up and who owns it.',
    'Find decisions, blockers, and deadlines across my calls.',
  ];

  return (
    <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-4 pb-6 pt-2 sm:px-6 lg:px-8">
      <motion.section
        id="ask"
        variants={riseVariants}
        className="flex flex-1 flex-col justify-center py-10 sm:py-16"
      >
        <div className="mx-auto w-full max-w-3xl text-center">
          <h1 className="mx-auto max-w-2xl text-3xl font-semibold tracking-tight text-neutral-900 sm:text-[48px] sm:leading-[1.04]">
            What should we ask Paper today?
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-neutral-600">
            Search meetings, summaries, action items, decisions, and blockers from one calm workspace.
          </p>

          <div className="mx-auto mt-8 w-full max-w-2xl rounded-2xl border border-neutral-200 bg-white p-3 text-left">
            <textarea
              rows={3}
              placeholder="Ask anything about your meetings, notes, follow-ups, or recordings."
              className="paper-scrollbar-hidden w-full resize-none rounded-md bg-transparent px-2 py-1 text-sm leading-7 text-neutral-900 outline-none placeholder:text-neutral-400"
            />
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                className="inline-flex items-center justify-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50"
              >
                <SparklesIcon size={14} className="text-neutral-600" />
                Ask Paper
              </button>
            </div>
          </div>

          <div className="mx-auto mt-6 w-full max-w-2xl space-y-2 text-left">
            {promptSuggestions.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-xs text-neutral-700 transition hover:bg-neutral-50 sm:text-sm"
              >
                <SparklesIcon size={14} className="mt-0.5 text-neutral-400" />
                <span className="leading-6">{prompt}</span>
              </button>
            ))}
          </div>
        </div>
      </motion.section>
    </div>
  );
}
