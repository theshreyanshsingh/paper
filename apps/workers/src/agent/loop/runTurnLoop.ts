import {
  isOpenRouterKeyRejectionErrorBody,
  OPENROUTER_KEY_REJECTED_CODE,
  OPENROUTER_KEY_REJECTED_MESSAGE,
  type AgentAttachmentRef,
  type AgentWirePayload,
} from '@paper/shared';
import {
  DEFAULT_MAX_AGENT_DEPTH,
  DEFAULT_MAX_AGENT_TURNS,
  DEEP_RESEARCH_MAX_MODEL_TURNS,
  MAX_DELEGATIONS_PER_RUN,
  MAX_TOOL_OUTPUT_CHARS,
  type AgentExecutionContext,
} from '../context';
import { sseHeartbeat, sseJsonEnvelope, sseJsonFrame } from '../stream/sse';
import { AGENT_CHAT_SYSTEM_PROMPT, buildEffectiveSystemPrompt } from '../agent-system';
import { maybeGenerateAgentThreadTitleAfterFirstMessage } from '../generate-chat-title';
import {
  createAgentThread,
  insertAssistantJson,
  insertStreamEvent,
  insertToolJson,
  insertUserMessage,
  maxCommittedStreamSeq,
  setThreadStatus,
} from '../store';
import { loadOpenAiMessagesForModel, buildThreadMeetingScopeSupplement } from '../hydrate-chat-messages';
import { loadThreadRecordingForViewer, recordingDisplayTitle } from '../thread-recordings';
import { buildAgentTools } from '../tools/registry';
import { runToolCallsPartitioned } from '../tools/runToolCalls';
import { extractWebSearchToolWire } from '../tools/webSearchWire';
import type { WorkerTool } from '../tools/types';
import {
  extractDelta,
  finalizeToolsFromAccumulator,
  mergeToolPieces,
  parseOpenAiSseBody,
  sanitizeToolCallArguments,
} from './openrouter';
import type { AccumulatedAssistantToolCall } from './openrouter';
import type { PaperBindings } from '../../types';
import { getOpenRouterJsonHeaders } from '../../lib/openrouter-client';
import { isWorkspaceKeyRejected } from '../../lib/workspace-ai-key';
import { fetchWithRetry } from '../fetch-retry';
import { parseContentJson } from '../history-repair';

/** First https URL after the Tavily citation block (full tool body, before wire truncation). */
function firstCitationUrlFromWebSearchResult(full: string): string | undefined {
  const marker = '## Citation URLs (critical)';
  const i = full.indexOf(marker);
  const slice = i >= 0 ? full.slice(i) : full;
  const m = slice.match(/https:\/\/[^\s,]+/i);
  if (!m?.[0]) return undefined;
  return m[0].replace(/[),.]+$/u, '').trimEnd();
}

function previewForWireToolResult(toolName: string, rawResult: string): string {
  const trimmedBase = trimOut(rawResult).slice(0, 520);
  if (toolName === 'paper_verify_web_source') {
    const url = rawResult.match(/^\s*-\s*url:\s*(.+)$/im)?.[1]?.trim();
    const verdict = rawResult.match(/\*\*(supported|partial|not_found|fetch_failed|blocked_url)\*\*/i)?.[1]?.toLowerCase();
    const one = [url, verdict ? `verdict: ${verdict}` : null].filter(Boolean).join('\n');
    return one ? `${one}\n${trimmedBase}`.slice(0, 720) : trimmedBase;
  }
  if (toolName !== 'paper_web_search') return trimmedBase;
  const firstUrl = firstCitationUrlFromWebSearchResult(rawResult);
  if (!firstUrl) return trimmedBase;
  return `${firstUrl}\n${trimOut(rawResult).slice(0, 480)}`.slice(0, 720);
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
/** Max wait for OpenRouter response headers (stream body has its own idle watchdog). */
const OPENROUTER_CONNECT_TIMEOUT_MS = 45_000;
const DELEGATE_SUB_TURNS = 4;
/** Batch streamed assistant tokens — kept small for snappy UI now that flushes are D1-free. */
const ASSISTANT_DELTA_FLUSH_CHARS = 384;
const ASSISTANT_DELTA_FLUSH_MS = 85;
/** Heartbeat cadence during TTFT / tool execution so intermediate proxies don't perceive idle. */
const SSE_HEARTBEAT_INTERVAL_MS = 15_000;
const SSE_HEARTBEAT_TICK_MS = 5_000;

function trimOut(s: string): string {
  if (s.length <= MAX_TOOL_OUTPUT_CHARS) return s;
  return `${s.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[truncated]`;
}

/**
 * Per-run streaming emitter. `seq` is allocated from an in-memory counter (seeded once from
 * D1 via `maxCommittedStreamSeq` at run start), avoiding a `SELECT MAX(seq)` round-trip per
 * event. `assistant_delta` chunks are wire-only — they're not persisted to `agent_stream_events`
 * because the final `assistant_message` (also persisted) carries the full text used for replay /
 * UI hydration.
 */
type StreamEmitter = {
  emit: (payload: AgentWirePayload) => Promise<void>;
  /** Used by the heartbeat tick to decide whether the stream is idle long enough to ping. */
  getLastSseWriteAt: () => number;
  /** Heartbeat path bumps this on its own writes so it doesn't re-fire immediately. */
  bumpLastSseWriteAt: () => void;
  isClosed: () => boolean;
  markClosed: () => void;
};

function createStreamEmitter(deps: {
  db: PaperBindings['DB'];
  threadId: string;
  writer: WritableStreamDefaultWriter<Uint8Array> | null;
  initialSeq: number;
  nowSec: () => number;
  waitUntil?: (p: Promise<unknown>) => void;
}): StreamEmitter {
  let seqCounter = deps.initialSeq;
  let closed = false;
  let lastSseWriteAt = Date.now();
  const threadId = deps.threadId;

  const bumpLastSseWriteAt = (): void => {
    lastSseWriteAt = Date.now();
  };

  return {
    isClosed: () => closed,
    markClosed: () => {
      closed = true;
    },
    getLastSseWriteAt: () => lastSseWriteAt,
    bumpLastSseWriteAt,
    emit: async (payload: AgentWirePayload): Promise<void> => {
      seqCounter += 1;
      const seq = seqCounter;
      const isDelta = payload.kind === 'assistant_delta';

      if (isDelta) {
        if (!deps.writer || closed) return;
        try {
          await sseJsonFrame(deps.writer, JSON.stringify({ seq, threadId, event: payload }));
          bumpLastSseWriteAt();
        } catch {
          closed = true;
        }
        return;
      }

      const now = deps.nowSec();
      if (!deps.writer || closed) {
        try {
          await insertStreamEvent(deps.db, threadId, seq, payload, now);
        } catch (err) {
          console.error('[agent-stream] persist (post-close) failed', err);
        }
        return;
      }

      const persistPromise = insertStreamEvent(deps.db, threadId, seq, payload, now).catch(
        (err) => {
          console.error('[agent-stream] persist failed', err);
        }
      );
      try {
        await sseJsonEnvelope(
          deps.writer,
          JSON.stringify({ seq, threadId, event: payload }),
          persistPromise as Promise<void>
        );
        bumpLastSseWriteAt();
      } catch {
        closed = true;
        if (deps.waitUntil) {
          deps.waitUntil(persistPromise);
        }
      }
    },
  };
}

function providerToolsDefs(tools: WorkerTool[]): Array<Record<string, unknown>> {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parametersJsonSchema,
    },
  }));
}

async function invokeModelStream(params: {
  env: PaperBindings;
  apiKey: string;
  messages: unknown[];
  tools?: Array<Record<string, unknown>>;
  signal?: AbortSignal;
  model: string;
}): Promise<Response> {
  const body: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    stream: true,
  };
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = 'auto';
  }
  return fetchWithRetry(
    OPENROUTER_URL,
    {
      method: 'POST',
      headers: getOpenRouterJsonHeaders(params.env, params.apiKey),
      body: JSON.stringify(body),
    },
    { signal: params.signal, headersTimeoutMs: OPENROUTER_CONNECT_TIMEOUT_MS, maxRetries: 2 }
  );
}

async function readLastAssistantText(db: PaperBindings['DB'], threadId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT content_json FROM agent_messages WHERE thread_id = ?1 AND role = 'assistant'
       ORDER BY sort_key DESC LIMIT 1`
    )
    .bind(threadId)
    .first<{ content_json: string }>();
  if (!row) return null;
  const j = parseContentJson(row.content_json);
  return j && typeof j.text === 'string' ? j.text : null;
}

export type RunAgentTurnLoopOpts = {
  ctx: AgentExecutionContext;
  sseWriter?: WritableStreamDefaultWriter<Uint8Array> | null;
  userMessageToAppend?: {
    text: string;
    clientMessageId?: string;
    attachments?: AgentAttachmentRef[];
    recordingIds?: string[];
  };
  maxTurnOverrides?: number;
};

export async function runAgentTurnLoop(
  opts: RunAgentTurnLoopOpts
): Promise<{ ok: boolean; recoverable?: boolean; error?: string; lastAssistantPreview?: string }> {
  const credential = opts.ctx.openRouterKey;
  const apiKey = credential.apiKey;

  const writer = opts.sseWriter ?? null;
  const nowSec = (): number => Math.floor(Date.now() / 1000);

  /**
   * Seed the in-memory seq counter from D1 once. Subsequent emits allocate seq locally so
   * the hot streaming path never pays a `SELECT MAX(seq)` round-trip per event.
   */
  const initialSeq = await maxCommittedStreamSeq(opts.ctx.db, opts.ctx.threadId);
  const emitter = createStreamEmitter({
    db: opts.ctx.db,
    threadId: opts.ctx.threadId,
    writer,
    initialSeq,
    nowSec,
    waitUntil: opts.ctx.waitUntil,
  });
  const emit = emitter.emit;

  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  if (writer) {
    heartbeatTimer = setInterval(() => {
      if (emitter.isClosed()) return;
      if (Date.now() - emitter.getLastSseWriteAt() < SSE_HEARTBEAT_INTERVAL_MS) return;
      sseHeartbeat(writer)
        .then(() => emitter.bumpLastSseWriteAt())
        .catch(() => emitter.markClosed());
    }, SSE_HEARTBEAT_TICK_MS);
  }

  /** Root run owns the budget; delegate children share the same object via `...opts.ctx`. */
  const delegationBudget =
    opts.ctx.delegationBudget ?? (opts.ctx.delegationBudget = { remaining: MAX_DELEGATIONS_PER_RUN });
  const canDelegate = opts.ctx.depth + 1 < DEFAULT_MAX_AGENT_DEPTH;

  const runDelegated = async (task: string): Promise<string> => {
    if (!canDelegate) {
      return 'paper_delegate refused: maximum delegate depth.';
    }
    if (delegationBudget.remaining <= 0) {
      return 'paper_delegate refused: delegation budget for this run is exhausted. Continue without delegating.';
    }
    delegationBudget.remaining -= 1;
    const t0 = nowSec();
    const childId = await createAgentThread(
      opts.ctx.db,
      opts.ctx.workspaceId,
      opts.ctx.d1UserId,
      null,
      opts.ctx.threadId,
      t0
    );
    await insertUserMessage(opts.ctx.db, childId, { text: task }, undefined, t0);
    await setThreadStatus(opts.ctx.db, childId, 'running', null, t0);
    const childCtx: AgentExecutionContext = {
      ...opts.ctx,
      threadId: childId,
      depth: opts.ctx.depth + 1,
      parentThreadId: opts.ctx.threadId,
      clientContext: undefined,
      // Sub-agents run inside the parent's request lifetime; they don't get their own waitUntil.
      waitUntil: undefined,
    };
    let sub: Awaited<ReturnType<typeof runAgentTurnLoop>>;
    try {
      sub = await runAgentTurnLoop({
        ctx: childCtx,
        sseWriter: null,
        maxTurnOverrides: DELEGATE_SUB_TURNS,
      });
    } catch (err) {
      sub = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const fin = (await readLastAssistantText(opts.ctx.db, childId).catch(() => null)) ?? '';
    try {
      await setThreadStatus(
        opts.ctx.db,
        childId,
        sub.ok ? 'completed' : 'interrupted',
        sub.error ?? null,
        nowSec()
      );
    } catch (err) {
      console.error('[agent-delegate] status update failed', err);
    }
    return trimOut(fin || (sub.error ? `Sub-agent error: ${sub.error}` : '(no output)'));
  };

  const tools = buildAgentTools({
    runDelegate: runDelegated,
    enableDelegate: canDelegate,
    enableWebSearch: opts.ctx.clientContext?.deepResearch === true,
  });

  /**
   * OpenRouter refused the workspace's own key (401/402/403). Not retryable by a resume, and the
   * platform key is never used instead: show the reason and stop.
   */
  const stopOnRejectedKey = async (): Promise<{ ok: false; recoverable: false; error: string }> => {
    await emit({ kind: 'error', code: OPENROUTER_KEY_REJECTED_CODE, message: OPENROUTER_KEY_REJECTED_MESSAGE });
    await emit({ kind: 'done', completed: false });
    await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'error', OPENROUTER_KEY_REJECTED_MESSAGE, nowSec());
    return { ok: false, recoverable: false, error: OPENROUTER_KEY_REJECTED_MESSAGE };
  };

  const emitInterrupted = async (recoverable: boolean, reason?: string): Promise<void> => {
    /**
     * Use the in-memory counter's current high-water mark for `lastSeq` so the client can resume
     * via `GET /threads/:tid/stream?afterSeq=<lastSeq>`. We don't round-trip D1 here because the
     * persisted `seq` for non-delta events matches the wire `seq` exactly.
     */
    const payload: AgentWirePayload = {
      kind: 'interrupted',
      recoverable,
      reason,
    };
    await emit(payload);
  };

  try {
    /**
     * Status flip + user-message insert are durability prerequisites for replay. They run
     * sequentially because the title generator (below) reads the inserted row's sort_key.
     */
    await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'running', null, nowSec());

    let shouldGenerateTitleInBackground = false;
    let titleSeed = '';
    if (opts.userMessageToAppend) {
      const inserted = await insertUserMessage(
        opts.ctx.db,
        opts.ctx.threadId,
        {
          text: opts.userMessageToAppend.text,
          ...(opts.userMessageToAppend.attachments?.length
            ? { attachments: opts.userMessageToAppend.attachments }
            : {}),
          ...(opts.userMessageToAppend.recordingIds?.length
            ? { recordingIds: opts.userMessageToAppend.recordingIds }
            : {}),
        },
        opts.userMessageToAppend.clientMessageId,
        nowSec()
      );
      if (
        opts.ctx.depth === 0 &&
        !inserted.duplicate &&
        inserted.sortKey === 0
      ) {
        shouldGenerateTitleInBackground = true;
        titleSeed =
          opts.userMessageToAppend.text.trim().slice(0, 280) ||
          (opts.userMessageToAppend.attachments?.[0]?.fileName?.trim().slice(0, 280) ?? '');
        if (!titleSeed.trim() && opts.userMessageToAppend.recordingIds?.length) {
          const rid = opts.userMessageToAppend.recordingIds[0]!.trim();
          const rec = await loadThreadRecordingForViewer(opts.ctx.db, opts.ctx.d1UserId, rid);
          titleSeed = recordingDisplayTitle(rec, 'Attached meeting').slice(0, 280);
        }
      }
    }

    /**
     * Title generation is a full OpenRouter round-trip (~1–3 s on production). Fire it in the
     * background so the user-visible chat stream starts immediately; the persisted `agent_threads.title`
     * UPDATE inside `maybeGenerateAgentThreadTitleAfterFirstMessage` survives the response close,
     * and the `thread_title` wire event is emitted whenever the call resolves (best effort).
     */
    if (shouldGenerateTitleInBackground) {
      const titlePromise = (async () => {
        try {
          const generatedTitle = await maybeGenerateAgentThreadTitleAfterFirstMessage(
            opts.ctx,
            titleSeed || 'Attachments'
          );
          if (generatedTitle && !emitter.isClosed()) {
            await emit({ kind: 'thread_title', title: generatedTitle });
          }
        } catch (err) {
          console.error('[agent-chat-title]', err);
        }
      })();
      if (opts.ctx.waitUntil) {
        opts.ctx.waitUntil(titlePromise);
      }
    }

    /** More model↔tool rounds when dashboard enables multi-step web research */
    const maxTurns =
      opts.maxTurnOverrides ??
      (opts.ctx.clientContext?.deepResearch === true ? DEEP_RESEARCH_MAX_MODEL_TURNS : DEFAULT_MAX_AGENT_TURNS);
    let turn = 0;
    let lastPreview = '';

    /**
     * Hydrate the full chat history (incl. attached meeting transcripts + R2 attachments) **once**
     * for this run, then mutate locally as we append assistant + tool messages between turns.
     * Avoids re-fetching the entire 220 KB-per-meeting transcript blob on every tool loop.
     */
    const hydratedHistory = await loadOpenAiMessagesForModel(
      opts.ctx.db,
      opts.ctx.env,
      opts.ctx.workspaceId,
      opts.ctx.d1UserId,
      opts.ctx.threadId
    );
    const threadScope = await buildThreadMeetingScopeSupplement(
      opts.ctx.db,
      opts.ctx.workspaceId,
      opts.ctx.d1UserId,
      opts.ctx.threadId
    );
    const systemContent = buildEffectiveSystemPrompt(
      AGENT_CHAT_SYSTEM_PROMPT + (threadScope.trim() ? `\n\n${threadScope.trimEnd()}` : ''),
      opts.ctx.clientContext
    );

    for (;;) {
      if (opts.ctx.signal?.aborted) {
        await emitInterrupted(true, 'aborted');
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', null, nowSec());
        return { ok: false, recoverable: true };
      }

      turn += 1;
      if (turn > maxTurns) {
        await emit({ kind: 'error', code: 'max_turns', message: `Stopped after ${maxTurns} model turns.` });
        await emit({ kind: 'done', completed: false });
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', 'max_turns', nowSec());
        return { ok: false, error: 'max_turns', recoverable: true, lastAssistantPreview: lastPreview };
      }

      const chatMessages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemContent },
        ...hydratedHistory,
      ];

      const resp = await invokeModelStream({
        env: opts.ctx.env,
        apiKey,
        messages: chatMessages,
        tools: providerToolsDefs(tools),
        signal: opts.ctx.signal,
        model: opts.ctx.openRouterChatModel,
      });

      if (!resp.ok || !resp.body) {
        const t = resp.ok ? '(no stream body)' : await resp.text().catch(() => '?');
        if (!resp.ok && isWorkspaceKeyRejected(credential, resp.status, t)) {
          return await stopOnRejectedKey();
        }
        await emit({ kind: 'error', code: 'openrouter_http', message: t.slice(0, 2048) });
        await emitInterrupted(true, 'openrouter');
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'error', `openrouter:${t.slice(0, 900)}`, nowSec());
        return { ok: false, recoverable: true, error: t };
      }

      let accText = '';
      /** Last non-empty `finish_reason` seen; absent at end-of-stream ⇒ truncated / interrupted. */
      let finishReason: string | undefined;
      let streamErrorMsg: string | undefined;
      /** OpenRouter can also refuse the key after the stream started (e.g. credits ran out). */
      let streamKeyRejected = false;
      const toolPieces = new Map<number, { id: string; name: string; arguments: string }>();
      let deltaBuf = '';
      let lastDeltaFlushAt = Date.now();

      const flushAssistantDeltas = async () => {
        if (deltaBuf.length === 0) return;
        const chunk = deltaBuf;
        deltaBuf = '';
        lastDeltaFlushAt = Date.now();
        await emit({ kind: 'assistant_delta', text: chunk });
      };

      try {
        for await (const part of parseOpenAiSseBody(resp.body)) {
          if ('doneMarker' in part) continue;
          if (part.json.error != null) {
            if (credential.source === 'workspace' && isOpenRouterKeyRejectionErrorBody(part.json.error)) {
              streamKeyRejected = true;
            }
            const e = part.json.error as { message?: unknown } | string;
            streamErrorMsg =
              typeof e === 'string'
                ? e
                : typeof e?.message === 'string'
                  ? e.message
                  : JSON.stringify(part.json.error).slice(0, 900);
            break;
          }
          const { deltaText, deltaToolPieces, finishReason: fr } = extractDelta(part.json);
          if (fr) finishReason = fr;
          if (deltaText) {
            accText += deltaText;
            lastPreview = (lastPreview + deltaText).slice(-280);
            deltaBuf += deltaText;
            const t = Date.now();
            if (
              deltaBuf.length >= ASSISTANT_DELTA_FLUSH_CHARS ||
              (deltaBuf.length > 0 && t - lastDeltaFlushAt >= ASSISTANT_DELTA_FLUSH_MS)
            ) {
              await flushAssistantDeltas();
            }
          }
          mergeToolPieces(toolPieces, deltaToolPieces);
        }
        await flushAssistantDeltas();
      } catch (streamErr) {
        const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
        await emitInterrupted(true, msg);
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', msg, nowSec());
        return { ok: false, recoverable: true, error: msg };
      }

      if (streamKeyRejected) {
        return await stopOnRejectedKey();
      }

      if (streamErrorMsg != null || !finishReason || finishReason === 'error') {
        const msg =
          streamErrorMsg != null
            ? `openrouter_stream_error: ${streamErrorMsg}`
            : finishReason === 'error'
              ? 'openrouter_stream_error: finish_reason=error'
              : 'openrouter_stream_truncated: stream ended without finish_reason';
        await emit({ kind: 'error', code: 'openrouter_stream', message: msg.slice(0, 2048) });
        await emitInterrupted(true, 'openrouter');
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', msg.slice(0, 900), nowSec());
        return { ok: false, recoverable: true, error: msg };
      }

      const toolCallsResolved = finalizeToolsFromAccumulator(toolPieces);

      if (toolCallsResolved.length > 0) {
        const asTools = sanitizeToolCallArguments(toolCallsResolved as AccumulatedAssistantToolCall[]);
        for (const tc of asTools) {
          const tn = tc.function?.name ?? 'unknown';
          if (tn === 'paper_web_search') {
            const wire = extractWebSearchToolWire(tc.function?.arguments);
            await emit({
              kind: 'tool_start',
              toolCallId: tc.id,
              toolName: tn,
              ...wire,
            });
          } else {
            await emit({
              kind: 'tool_start',
              toolCallId: tc.id,
              toolName: tn,
            });
          }
        }

        await insertAssistantJson(opts.ctx.db, opts.ctx.threadId, {
          text: accText.length > 0 ? accText : '',
          tool_calls: asTools,
        }, nowSec());

        /** Mirror the persisted assistant turn into the local history cache. */
        hydratedHistory.push(
          accText.length > 0
            ? { role: 'assistant', content: [{ type: 'text', text: accText }], tool_calls: asTools }
            : { role: 'assistant', content: null, tool_calls: asTools }
        );

        const tcLite = asTools.map((t) => ({
          id: t.id,
          name: t.function!.name,
          arguments: t.function!.arguments ?? '{}',
        }));

        const toolOut = await runToolCallsPartitioned(opts.ctx, tcLite, tools);

        for (const tc of tcLite) {
          await emit({ kind: 'tool_end', toolCallId: tc.id, toolName: tc.name });
        }
        for (const o of toolOut) {
          await emit({
            kind: 'tool_result',
            toolCallId: o.toolCallId,
            toolName: o.name,
            resultPreview: previewForWireToolResult(o.name, o.result),
            isError: o.result.includes('<tool_use_error>'),
          });
          const trimmedResult = trimOut(o.result);
          await insertToolJson(opts.ctx.db, opts.ctx.threadId, o.toolCallId, trimmedResult, nowSec());
          hydratedHistory.push({
            role: 'tool',
            tool_call_id: o.toolCallId,
            content: trimmedResult,
          });
        }
        continue;
      }

      await insertAssistantJson(opts.ctx.db, opts.ctx.threadId, { text: accText }, nowSec());
      hydratedHistory.push({ role: 'assistant', content: accText });
      await emit({ kind: 'assistant_message', text: accText });
      await emit({ kind: 'done', completed: true });
      await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'completed', null, nowSec());
      return { ok: true, lastAssistantPreview: accText.slice(0, 4000) };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    try {
      await emitInterrupted(true, msg);
    } catch (emitErr) {
      console.error('[agent-loop] emit interrupted failed', emitErr);
    }
    try {
      await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', msg.slice(0, 900), nowSec());
    } catch (statusErr) {
      console.error('[agent-loop] status update failed', statusErr);
    }
    return { ok: false, recoverable: true, error: msg };
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
  }
}
