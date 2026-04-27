'use client';

import { createContext, useContext, type ReactNode } from 'react';

type Value = {
  notifyRenamed: (channelId: string, name: string) => void;
  /** Remove from list and redirect if the deleted channel is open. */
  notifyDeleted: (channelId: string) => void;
};

const Ctx = createContext<Value | null>(null);

export function WorkspaceChannelMutationsProvider({
  value,
  children,
}: {
  value: Value;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const noop: Value = {
  notifyRenamed: () => {
    // No provider (e.g. storybook) — no-op
  },
  notifyDeleted: () => {
    // No provider
  },
};

export function useWorkspaceChannelMutations(): Value {
  return useContext(Ctx) ?? noop;
}
