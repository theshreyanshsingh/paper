'use client';

import type { ComponentType } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { useMemo, useState } from 'react';
import { FolderOpenIcon } from '@/components/dashboard/icons/folder-open-icon';
import { HouseIcon } from '@/components/dashboard/icons/house-icon';
import { MenuIcon } from '@/components/dashboard/icons/menu-icon';
import { PlusIcon } from '@/components/dashboard/icons/plus-icon';
import { SearchIcon } from '@/components/dashboard/icons/search-icon';
import { SettingsIcon } from '@/components/dashboard/icons/settings-icon';
import { SparklesIcon } from '@/components/dashboard/icons/sparkles-icon';
import { mktSerifTitle } from '@/lib/marketing';

type WorkspaceDashboardProps = {
  currentView: 'dashboard' | 'workspace';
  workspaceId: string;
  userName: string;
  email: string;
};

type AnimatedIcon = ComponentType<{
  className?: string;
  size?: number;
  isAnimated?: boolean;
}>;

type NavItem = {
  label: string;
  href: string;
  icon?: AnimatedIcon;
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

const mobileSidebarVariants = {
  hidden: { x: -20, opacity: 0 },
  visible: {
    x: 0,
    opacity: 1,
    transition: { duration: 0.24, ease: motionEase },
  },
  exit: {
    x: -20,
    opacity: 0,
    transition: { duration: 0.18, ease: motionEase },
  },
};

const controlClass =
  'inline-flex items-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50 hover:text-neutral-900';

function SidebarLink({
  item,
  onClick,
}: {
  item: NavItem;
  onClick?: () => void;
}) {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      onClick={onClick}
      className={
        item.active
          ? 'flex items-center gap-2 rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium text-neutral-900 transition'
          : 'flex items-center gap-2 rounded-md px-2 py-1 text-xs text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-900'
      }
    >
      {Icon ? <Icon size={15} className={item.active ? 'text-neutral-900' : 'text-neutral-500'} /> : null}
      <span>{item.label}</span>
    </Link>
  );
}

function ChannelLink({
  label,
  onClick,
}: {
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
    >
      <span className="font-mono text-[11px] text-neutral-400">#</span>
      <span>{label}</span>
    </button>
  );
}

export function WorkspaceDashboard({
  currentView,
  workspaceId,
  userName,
  email,
}: WorkspaceDashboardProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const firstName = useMemo(() => userName.trim().split(/\s+/)[0] || 'there', [userName]);
  const initial = useMemo(() => (email.trim()[0] ?? '?').toUpperCase(), [email]);

  const primaryNav: NavItem[] = [
    { label: 'Home', href: '/dashboard', icon: HouseIcon, active: currentView === 'dashboard' },
    { label: 'Meetings', href: `/w/${workspaceId}`, icon: FolderOpenIcon, active: currentView === 'workspace' },
    { label: 'Notes', href: '#notes', icon: SparklesIcon },
  ];

  const bottomNav: NavItem[] = [
    { label: 'Teams', href: '#teams', icon: FolderOpenIcon },
    { label: 'Settings', href: '#settings', icon: SettingsIcon },
  ];

  const promptSuggestions = [
    'Summarize the last meeting in one clear update.',
    'Pull out every follow-up and who owns it.',
    'Find decisions, blockers, and deadlines across my calls.',
  ];

  const sidebar = (
    <div className="flex h-full flex-col overflow-hidden bg-white px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/dashboard"
          className={`${mktSerifTitle} rounded-md px-2 py-1 text-[30px] leading-none transition hover:bg-neutral-100`}
        >
          Paper
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="inline-flex rounded-md px-2 py-1 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900 lg:hidden"
          aria-label="Close sidebar"
        >
          <PlusIcon size={18} className="rotate-45" />
        </button>
      </div>

      <div className="mt-5 rounded-xl border border-neutral-200 bg-neutral-50 p-3 shadow-[0_14px_30px_rgba(23,23,23,0.035)]">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-xs font-semibold text-white">
            {initial}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-neutral-900">{userName}</p>
            <p className="truncate text-xs text-neutral-500">{firstName}&apos;s workspace</p>
          </div>
        </div>
        <p className="mt-3 truncate rounded-md border border-neutral-200 bg-white px-2 py-1 font-mono text-[11px] text-neutral-500">
          {workspaceId}
        </p>
      </div>

      <button type="button" className={`${controlClass} mt-4 w-full justify-start`}>
        <PlusIcon size={15} className="text-neutral-600" />
        New thread
      </button>

      <div className="mt-6 space-y-5">
        <nav className="space-y-1">
          {primaryNav.map((item) => (
            <SidebarLink key={item.label} item={item} onClick={() => setSidebarOpen(false)} />
          ))}
        </nav>

        <div>
          <p className="px-2 text-[11px] font-medium uppercase tracking-[0.18em] text-neutral-400">Channels</p>
          <div className="mt-2 space-y-1">
            {['general', 'action-items', 'recordings'].map((item) => (
              <ChannelLink key={item} label={item} onClick={() => setSidebarOpen(false)} />
            ))}
          </div>
        </div>
      </div>

      <div className="mt-auto space-y-1 pt-6">
        {bottomNav.map((item) => (
          <SidebarLink key={item.label} item={item} onClick={() => setSidebarOpen(false)} />
        ))}
      </div>
    </div>
  );

  return (
    <div className="h-dvh bg-white text-neutral-900">
      <div className="grid h-full min-h-0 lg:grid-cols-[264px_minmax(0,1fr)]">
        <aside className="hidden h-full overflow-hidden border-r border-neutral-200 bg-white lg:block">
          {sidebar}
        </aside>

        <AnimatePresence>
          {sidebarOpen ? (
            <>
              <motion.button
                type="button"
                aria-label="Close sidebar overlay"
                className="fixed inset-0 z-40 bg-neutral-950/8 lg:hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setSidebarOpen(false)}
              />
              <motion.aside
                className="fixed inset-y-0 left-0 z-50 w-[84vw] max-w-[290px] overflow-hidden rounded-r-2xl bg-white shadow-[0_24px_72px_rgba(23,23,23,0.14)] lg:hidden"
                variants={mobileSidebarVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                {sidebar}
              </motion.aside>
            </>
          ) : null}
        </AnimatePresence>

        <motion.main
          variants={shellVariants}
          initial="hidden"
          animate="visible"
          className="flex min-h-0 flex-col bg-white"
        >
          <motion.header variants={riseVariants} className="shrink-0 bg-white px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="inline-flex rounded-md border border-neutral-200 bg-white px-2 py-1 text-neutral-700 transition hover:bg-neutral-50 lg:hidden"
                  aria-label="Open sidebar"
                >
                  <MenuIcon size={16} className="text-neutral-700" />
                </button>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-neutral-900">Paper Chat</p>
                  <p className="truncate text-[11px] text-neutral-500">{firstName}&apos;s workspace</p>
                </div>
              </div>

              <label className="hidden min-w-[240px] items-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-1 shadow-[0_10px_20px_rgba(23,23,23,0.03)] sm:flex">
                <SearchIcon size={14} className="text-neutral-400" />
                <input
                  type="text"
                  placeholder="Search"
                  className="min-w-0 flex-1 bg-transparent text-xs text-neutral-900 outline-none placeholder:text-neutral-400"
                />
              </label>
            </div>
          </motion.header>

          <div className="min-h-0 flex-1 overflow-y-auto bg-white">
            <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-4 pb-6 pt-2 sm:px-6 lg:px-8">
              <motion.section
                id="chat"
                variants={riseVariants}
                className="flex flex-1 flex-col justify-center py-4 sm:py-6"
              >
                <div className="mx-auto w-full max-w-3xl">
                  <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-1 text-[11px] font-medium text-neutral-600">
                    <SparklesIcon size={13} className="text-neutral-500" />
                    Workspace chat
                  </span>
                  <h1 className="mt-4 text-4xl font-semibold tracking-tight text-neutral-900 sm:text-[56px] sm:leading-[1.02]">
                    Ask Paper about your meetings.
                  </h1>
                  <p className="mt-3 max-w-2xl text-sm leading-7 text-neutral-600">
                    Search notes, summaries, action items, decisions, and blockers across {firstName}&apos;s workspace from one chat-first screen.
                  </p>

                  <div className="mt-8 space-y-2">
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

              <motion.section
                id="notes"
                variants={riseVariants}
                className="mx-auto w-full max-w-3xl rounded-[28px] border border-neutral-200 bg-white p-3 shadow-[0_22px_56px_rgba(23,23,23,0.04)] sm:p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs font-medium text-neutral-600">
                    Add context
                  </span>
                  <span className="text-[11px] text-neutral-400">Workspace aware</span>
                </div>

                <textarea
                  rows={6}
                  placeholder="Ask anything about your meetings, notes, follow-ups, or recordings."
                  className="mt-4 w-full resize-none bg-transparent text-sm leading-7 text-neutral-900 outline-none placeholder:text-neutral-400"
                />

                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-neutral-400">Current workspace</p>
                    <p className="mt-1 truncate font-mono text-[11px] text-neutral-500">{workspaceId}</p>
                  </div>
                  <button
                    type="button"
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs font-medium text-white transition hover:border-neutral-800 hover:bg-neutral-800"
                  >
                    <SparklesIcon size={14} className="text-white" />
                    Ask Paper
                  </button>
                </div>
              </motion.section>
            </div>
          </div>
        </motion.main>
      </div>
    </div>
  );
}
