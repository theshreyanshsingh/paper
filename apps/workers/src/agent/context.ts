import type { AgentWirePayload, AgentClientContext } from '@paper/shared';
import type { PaperBindings } from '../types';
import type { OpenRouterCredential } from '../lib/workspace-ai-key';

export const DEFAULT_MAX_AGENT_TURNS = 12;
/** Extra model↔tool rounds when dashboard enables “deep research”. */
/** Planner + batched Tavily sweep + gap-fill turns + synthesis (Deep research UX may run minutes). */
export const DEEP_RESEARCH_MAX_MODEL_TURNS = 48;
export const DEFAULT_MAX_AGENT_DEPTH = 3;
export const MAX_TOOL_OUTPUT_CHARS = 24_000;
/** Max `paper_delegate` sub-agent runs per root run (shared across all nesting levels). */
export const MAX_DELEGATIONS_PER_RUN = 6;

export type EmitFn = (
  seq: number,
  payload: AgentWirePayload,
  persistedBeforeSend: Promise<void>
) => Promise<void>;

export type AgentExecutionContext = {
  env: PaperBindings;
  db: NonNullable<PaperBindings['DB']>;
  workspaceId: string;
  /** D1 users.id */
  d1UserId: string;
  threadId: string;
  signal?: AbortSignal;
  /** Delegate nesting guard */
  depth: number;
  parentThreadId: string | null;
  continuationRevision: number;
  /** Effective OpenRouter model id for this run */
  openRouterChatModel: string;
  /**
   * OpenRouter key for this run, resolved once for the thread's workspace: its own key when it has
   * one, else the platform key. Delegates and the chat title reuse it (spread from the parent).
   */
  openRouterKey: OpenRouterCredential;
  /** Optional client-supplied clock for system prompt */
  clientContext?: AgentClientContext;
  /**
   * Optional `ExecutionContext.waitUntil` from the Worker route. Lets us continue D1 writes
   * (e.g. background chat-title generation) after the SSE response body is closed without
   * blocking the user-visible stream. Safe to leave undefined for sub-agent runs.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
  /**
   * Shared, mutable delegation budget for the whole root run. Child contexts spread the parent
   * context so they reference the same object. Created lazily at the root if absent.
   */
  delegationBudget?: { remaining: number };
};
