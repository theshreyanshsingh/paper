import type { AgentAttachmentRef, AgentWirePayload } from '@paper/shared';
import {
  DEFAULT_MAX_AGENT_DEPTH,
  DEFAULT_MAX_AGENT_TURNS,
  DEEP_RESEARCH_MAX_MODEL_TURNS,
  MAX_TOOL_OUTPUT_CHARS,
  type AgentExecutionContext,
} from '../context';
import { sseJsonEnvelope } from '../stream/sse';
import { AGENT_CHAT_SYSTEM_PROMPT, buildEffectiveSystemPrompt } from '../agent-system';
import { maybeGenerateAgentThreadTitleAfterFirstMessage } from '../generate-chat-title';
import {
  createAgentThread,
  insertAssistantJson,
  insertStreamEvent,
  insertToolJson,
  insertUserMessage,
  maxCommittedStreamSeq,
  nextStreamSeq,
  setThreadStatus,
} from '../store';
import { loadOpenAiMessagesForModel, buildThreadMeetingScopeSupplement } from '../hydrate-chat-messages';
import { buildAgentTools } from '../tools/registry';
import { runToolCallsPartitioned } from '../tools/runToolCalls';
import { extractWebSearchToolWire } from '../tools/webSearchWire';
import type { WorkerTool } from '../tools/types';
import {
  extractDelta,
  finalizeToolsFromAccumulator,
  mergeToolPieces,
  parseOpenAiSseBody,
} from './openrouter';
import type { AccumulatedAssistantToolCall } from './openrouter';
import type { PaperBindings } from '../../types';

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
const DELEGATE_SUB_TURNS = 4;
/** Batch streamed assistant tokens so we don't await a D1 write per chunk (that serializes the whole OpenRouter stream). */
const ASSISTANT_DELTA_FLUSH_CHARS = 384;
const ASSISTANT_DELTA_FLUSH_MS = 85;

function trimOut(s: string): string {
  if (s.length <= MAX_TOOL_OUTPUT_CHARS) return s;
  return `${s.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[truncated]`;
}

async function persistEmit(
  db: PaperBindings['DB'],
  threadId: string,
  now: number,
  payload: AgentWirePayload,
  writer: WritableStreamDefaultWriter<Uint8Array> | null
): Promise<void> {
  const seq = await nextStreamSeq(db, threadId);
  const persistPromise = insertStreamEvent(db, threadId, seq, payload, now);
  if (writer) {
    await sseJsonEnvelope(writer, JSON.stringify({ seq, threadId, event: payload }), persistPromise);
  } else {
    await persistPromise;
  }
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
  return fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': params.env.PAPER_APP_URL ?? 'http://localhost:3000',
      'X-Title': 'Paper',
    },
    body: JSON.stringify(body),
    signal: params.signal,
  });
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
  const j = JSON.parse(row.content_json) as { text?: string };
  return typeof j.text === 'string' ? j.text : null;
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
  const apiKey = opts.ctx.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: 'OPENROUTER_API_KEY is not configured on the Worker.' };
  }

  const writer = opts.sseWriter ?? null;
  const nowSec = (): number => Math.floor(Date.now() / 1000);
  let now = nowSec();

  const runDelegated = async (task: string): Promise<string> => {
    if (opts.ctx.depth >= DEFAULT_MAX_AGENT_DEPTH) {
      return 'paper_delegate refused: maximum delegate depth.';
    }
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
    };
    const sub = await runAgentTurnLoop({
      ctx: childCtx,
      sseWriter: null,
      maxTurnOverrides: DELEGATE_SUB_TURNS,
    });
    const fin = (await readLastAssistantText(opts.ctx.db, childId)) ?? '';
    await setThreadStatus(
      opts.ctx.db,
      childId,
      sub.ok ? 'completed' : 'interrupted',
      sub.error ?? null,
      nowSec()
    );
    return trimOut(fin || (sub.error ? `Sub-agent error: ${sub.error}` : '(no output)'));
  };

  const tools = buildAgentTools({
    runDelegate: runDelegated,
    enableWebSearch: opts.ctx.clientContext?.deepResearch === true,
  });

  const persistLocal = async (payload: AgentWirePayload) =>
    persistEmit(opts.ctx.db, opts.ctx.threadId, now, payload, writer);

  const persistInterrupted = async (
    recoverable: boolean,
    reason?: string
  ): Promise<void> => {
    const lastSeq = await maxCommittedStreamSeq(opts.ctx.db, opts.ctx.threadId);
    const payload: AgentWirePayload = {
      kind: 'interrupted',
      recoverable,
      reason,
      ...(lastSeq > 0 ? { lastSeq } : {}),
    };
    await persistLocal(payload);
  };

  try {
    await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'running', null, now);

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
        now
      );
      if (
        opts.ctx.depth === 0 &&
        !inserted.duplicate &&
        inserted.sortKey === 0
      ) {
        try {
          let titleSeed =
            opts.userMessageToAppend.text.trim().slice(0, 280) ||
            (opts.userMessageToAppend.attachments?.[0]?.fileName?.trim().slice(0, 280) ??
              '');
          if (!titleSeed.trim() && opts.userMessageToAppend.recordingIds?.length) {
            const rid = opts.userMessageToAppend.recordingIds[0]!.trim();
            const rt = await opts.ctx.db
              .prepare(`SELECT title FROM recordings WHERE id = ?1 AND workspace_id = ?2`)
              .bind(rid, opts.ctx.workspaceId)
              .first<{ title: string | null }>();
            titleSeed =
              (typeof rt?.title === 'string' && rt.title.trim()
                ? rt.title.trim()
                : 'Attached meeting'
              ).slice(0, 280);
          }
          const generatedTitle = await maybeGenerateAgentThreadTitleAfterFirstMessage(
            opts.ctx,
            titleSeed || 'Attachments'
          );
          if (generatedTitle) {
            now = nowSec();
            await persistLocal({ kind: 'thread_title', title: generatedTitle });
          }
        } catch (err) {
          console.error('[agent-chat-title]', err);
        }
      }
    }

    /** More model↔tool rounds when dashboard enables multi-step web research */
    const maxTurns =
      opts.maxTurnOverrides ??
      (opts.ctx.clientContext?.deepResearch === true ? DEEP_RESEARCH_MAX_MODEL_TURNS : DEFAULT_MAX_AGENT_TURNS);
    let turn = 0;
    let lastPreview = '';

    for (;;) {
      if (opts.ctx.signal?.aborted) {
        await persistInterrupted(true, 'aborted');
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', null, nowSec());
        return { ok: false, recoverable: true };
      }

      turn += 1;
      if (turn > maxTurns) {
        await persistLocal({ kind: 'error', code: 'max_turns', message: `Stopped after ${maxTurns} model turns.` });
        await persistLocal({ kind: 'done', completed: false });
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', 'max_turns', nowSec());
        return { ok: false, error: 'max_turns', recoverable: true, lastAssistantPreview: lastPreview };
      }

      now = nowSec();
      const history = await loadOpenAiMessagesForModel(
        opts.ctx.db,
        opts.ctx.env,
        opts.ctx.workspaceId,
        opts.ctx.d1UserId,
        opts.ctx.threadId
      );
      const threadScope = await buildThreadMeetingScopeSupplement(
        opts.ctx.db,
        opts.ctx.workspaceId,
        opts.ctx.threadId
      );
      const systemContent = buildEffectiveSystemPrompt(
        AGENT_CHAT_SYSTEM_PROMPT + (threadScope.trim() ? `\n\n${threadScope.trimEnd()}` : ''),
        opts.ctx.clientContext
      );
      const chatMessages: Array<Record<string, unknown>> = [
        { role: 'system', content: systemContent },
        ...history,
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
        await persistLocal({ kind: 'error', code: 'openrouter_http', message: t.slice(0, 2048) });
        await persistInterrupted(true, 'openrouter');
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'error', `openrouter:${t.slice(0, 900)}`, nowSec());
        return { ok: false, recoverable: true, error: t };
      }

      let accText = '';
      const toolPieces = new Map<number, { id: string; name: string; arguments: string }>();
      let deltaBuf = '';
      let lastDeltaFlushAt = Date.now();

      const flushAssistantDeltas = async () => {
        if (deltaBuf.length === 0) return;
        const chunk = deltaBuf;
        deltaBuf = '';
        lastDeltaFlushAt = Date.now();
        await persistLocal({ kind: 'assistant_delta', text: chunk });
      };

      try {
        for await (const part of parseOpenAiSseBody(resp.body)) {
          if ('doneMarker' in part) continue;
          const { deltaText, deltaToolPieces } = extractDelta(part.json);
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
        await persistInterrupted(true, msg);
        await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', msg, nowSec());
        return { ok: false, recoverable: true };
      }

      now = nowSec();
      const toolCallsResolved = finalizeToolsFromAccumulator(toolPieces);

      if (toolCallsResolved.length > 0) {
        const asTools = toolCallsResolved as AccumulatedAssistantToolCall[];
        for (const tc of asTools) {
          const tn = tc.function?.name ?? 'unknown';
          if (tn === 'paper_web_search') {
            const wire = extractWebSearchToolWire(tc.function?.arguments);
            await persistLocal({
              kind: 'tool_start',
              toolCallId: tc.id,
              toolName: tn,
              ...wire,
            });
          } else {
            await persistLocal({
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

        const tcLite = asTools.map((t) => ({
          id: t.id,
          name: t.function!.name,
          arguments: t.function!.arguments ?? '{}',
        }));

        const toolOut = await runToolCallsPartitioned(opts.ctx, tcLite, tools);

        for (const tc of tcLite) {
          await persistLocal({ kind: 'tool_end', toolCallId: tc.id, toolName: tc.name });
        }
        for (const o of toolOut) {
          await persistLocal({
            kind: 'tool_result',
            toolCallId: o.toolCallId,
            toolName: o.name,
            resultPreview: previewForWireToolResult(o.name, o.result),
            isError: o.result.includes('<tool_use_error>'),
          });
          await insertToolJson(opts.ctx.db, opts.ctx.threadId, o.toolCallId, trimOut(o.result), nowSec());
        }
        continue;
      }

      await insertAssistantJson(opts.ctx.db, opts.ctx.threadId, { text: accText }, nowSec());
      await persistLocal({ kind: 'assistant_message', text: accText });
      await persistLocal({ kind: 'done', completed: true });
      await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'completed', null, nowSec());
      return { ok: true, lastAssistantPreview: accText.slice(0, 4000) };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    now = nowSec();
    await persistInterrupted(true, msg);
    await setThreadStatus(opts.ctx.db, opts.ctx.threadId, 'interrupted', msg, nowSec());
    return { ok: false, recoverable: true, error: msg };
  }
}
