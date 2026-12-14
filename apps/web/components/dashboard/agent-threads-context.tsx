'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type AgentThreadRow = {
  id: string;
  /** Workspace the thread lives in (rename, delete and open must target it). */
  workspaceId?: string;
  title: string | null;
  status: string;
  continuation_revision: number;
  created_at: number;
  updated_at: number;
};

type AgentThreadsContextValue = {
  /** The user's own (personal) workspace: where a chat lives when nothing names another one. */
  homeWorkspaceId: string;
  /** The user's threads across every workspace they're a member of, newest first. */
  threads: AgentThreadRow[];
  refreshThreads: () => Promise<void>;
  /** Merge a title into the list so the Conversations menu updates before the next refresh. */
  patchThreadTitle: (threadId: string, title: string | null, workspaceId?: string | null) => void;
  /** Drop a thread locally after delete (API already succeeded). */
  removeThread: (threadId: string) => void;
};

const AgentThreadsContext = createContext<AgentThreadsContextValue | null>(null);

export function AgentThreadsProvider({
  homeWorkspaceId,
  children,
}: {
  homeWorkspaceId: string;
  children: ReactNode;
}) {
  const [threads, setThreads] = useState<AgentThreadRow[]>([]);

  const patchThreadTitle = useCallback((threadId: string, title: string | null, workspaceId?: string | null) => {
    const now = Math.floor(Date.now() / 1000);
    setThreads((prev) => {
      const i = prev.findIndex((t) => t.id === threadId);
      if (i >= 0) {
        return prev.map((t) => (t.id === threadId ? { ...t, title: title ?? t.title, updated_at: now } : t));
      }
      return [
        {
          id: threadId,
          ...(workspaceId ? { workspaceId } : {}),
          title,
          status: 'idle',
          continuation_revision: 0,
          created_at: now,
          updated_at: now,
        },
        ...prev,
      ];
    });
  }, []);

  const refreshThreads = useCallback(async () => {
    try {
      const r = await fetch('/api/agent/threads', { cache: 'no-store' });
      if (!r.ok) return;
      const j = (await r.json()) as { threads?: AgentThreadRow[] };
      const list = Array.isArray(j.threads) ? j.threads : [];
      const seen = new Set<string>();
      setThreads(list.filter((row) => {
        if (seen.has(row.id)) return false;
        seen.add(row.id);
        return true;
      }));
    } catch {
      /* ignore */
    }
  }, []);

  const removeThread = useCallback((threadId: string) => {
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
  }, []);

  useEffect(() => {
    void refreshThreads();
  }, [refreshThreads]);

  const value = useMemo(
    () => ({ homeWorkspaceId, threads, refreshThreads, patchThreadTitle, removeThread }),
    [homeWorkspaceId, threads, refreshThreads, patchThreadTitle, removeThread]
  );

  return <AgentThreadsContext.Provider value={value}>{children}</AgentThreadsContext.Provider>;
}

export function useAgentThreads(): AgentThreadsContextValue {
  const v = useContext(AgentThreadsContext);
  if (!v) {
    throw new Error('useAgentThreads must be used within AgentThreadsProvider');
  }
  return v;
}
