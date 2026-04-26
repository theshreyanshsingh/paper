'use client';

import type { ComponentType, ReactNode, Ref } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FolderOpenIcon } from '@/components/dashboard/icons/folder-open-icon';
import { HouseIcon } from '@/components/dashboard/icons/house-icon';
import { MenuIcon } from '@/components/dashboard/icons/menu-icon';
import { SearchIcon } from '@/components/dashboard/icons/search-icon';
import { SparklesIcon } from '@/components/dashboard/icons/sparkles-icon';
import { mktSerifTitle } from '@/lib/marketing';

type DashboardView = 'dashboard' | 'meetings' | 'recording';

type DashboardShellProps = {
  currentView?: DashboardView;
  workspaceId: string;
  email: string;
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

const SettingsGlyph = forwardRef<AnimatedIconHandle, { className?: string; size?: number; isAnimated?: boolean }>(
  ({ className, size = 15 }, ref) => {
    useImperativeHandle(ref, () => ({
      startAnimation: () => undefined,
      stopAnimation: () => undefined,
    }));

    return (
      <span className={`inline-flex items-center justify-center ${className ?? ''}`} style={{ width: size, height: size }}>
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
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 0 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1A2 2 0 0 1 4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1A2 2 0 0 1 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.6V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.6h.1a1.7 1.7 0 0 0 1.9-.3l.1-.1A2 2 0 0 1 19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.6 1h.1a2 2 0 0 1 0 4H21a1.7 1.7 0 0 0-1.6 1Z" />
        </svg>
      </span>
    );
  }
);
SettingsGlyph.displayName = 'SettingsGlyph';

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
  label,
  compact,
  onClick,
}: {
  label: string;
  compact: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      title={compact ? label : undefined}
      onClick={onClick}
      className={
        compact
          ? 'flex h-8 w-8 items-center justify-center rounded-md px-2 py-1 text-xs text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900'
          : 'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900'
      }
    >
      <span className="font-mono text-[11px] text-neutral-400">#</span>
      <span className={compact ? 'sr-only' : ''}>{label}</span>
    </button>
  );
}

export function DashboardShell({ currentView, workspaceId, email, children }: DashboardShellProps) {
  const pathname = usePathname();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [compact, setCompact] = useState(true);
  const [brandHovered, setBrandHovered] = useState(false);
  const [recordingTopBar, setRecordingTopBar] = useState<DashboardRecordingTopBar | null>(null);
  const initial = (email.trim()[0] ?? '?').toUpperCase();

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

  const resolvedView: DashboardView =
    currentView ??
    (pathname.includes('/recordings/')
      ? 'recording'
      : pathname.startsWith('/w/')
        ? 'meetings'
        : 'dashboard');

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
    { label: 'Notes', href: '/dashboard#ask', icon: SparklesIcon },
  ];

  const bottomNav: NavItem[] = [
    { label: 'Teams', href: '#teams', icon: FolderOpenIcon },
    { label: 'Settings', href: '#settings', icon: SettingsGlyph },
  ];

  const sidebar = (isMobile = false) => {
    const isCompact = !isMobile && compact;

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
            <p className={`px-2 text-[11px] font-medium uppercase tracking-[0.18em] text-neutral-400 ${isCompact ? 'sr-only' : ''}`}>
              Channels
            </p>
            <div className={isCompact ? 'flex flex-col items-center space-y-1' : 'mt-2 space-y-1'}>
              {['general', 'action-items', 'recordings'].map((item) => (
                <ChannelLink
                  key={item}
                  label={item}
                  compact={isCompact}
                  onClick={() => setMobileSidebarOpen(false)}
                />
              ))}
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
        </div>
      </div>
    );
  };

  return (
    <SetDashboardRecordingTopBarContext.Provider value={setRecordingTopBar}>
      <div className="h-dvh bg-white text-neutral-900">
      <div className="flex h-full min-h-0 flex-row">
        <motion.aside
          className="hidden h-full overflow-hidden border-r border-neutral-200 bg-white lg:block"
          initial={false}
          animate={{ width: compact ? 64 : 228 }}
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
          <motion.header variants={riseVariants} className="shrink-0 bg-white px-4 py-3 sm:px-6 lg:px-8">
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
                    className="truncate text-xs text-neutral-900 sm:text-sm"
                    title={`${recordingTopBar.title} · ${recordingTopBar.subtitle}`}
                  >
                    <span className="font-semibold tracking-tight">{recordingTopBar.title}</span>
                    <span className="font-normal text-neutral-500"> · {recordingTopBar.subtitle}</span>
                  </p>
                ) : null}
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-2">
                <label className="hidden min-w-[240px] items-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-1 sm:flex">
                  <SearchIcon size={14} className="text-neutral-400" />
                  <input
                    type="text"
                    placeholder="Search"
                    className="min-w-0 flex-1 bg-transparent text-xs text-neutral-900 outline-none placeholder:text-neutral-400"
                  />
                </label>
                <Link
                  href="/dashboard"
                  aria-label={`Open dashboard for ${email}`}
                  title={email}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] font-semibold text-neutral-700 transition hover:bg-neutral-50"
                >
                  {initial}
                </Link>
              </div>
            </div>
          </motion.header>

          <div className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto scroll-smooth bg-white">
            {children}
          </div>
        </motion.main>
      </div>
    </div>
    </SetDashboardRecordingTopBarContext.Provider>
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
