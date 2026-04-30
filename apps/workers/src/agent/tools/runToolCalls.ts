import type { AgentExecutionContext } from '../context';
import type { WorkerTool } from './types';
import { concurrencyFlag } from './types';

type ToolCallLite = {
  id: string;
  name: string;
  arguments: string;
};

/**
 * Partition tool calls like Claude Code — consecutive concurrency-safe batches run parallel
 * capped by concurrency cap (default max).
 */
export function partitionToolCalls(
  toolCalls: ToolCallLite[],
  toolsByName: Map<string, WorkerTool>
): Array<{ concurrencySafe: boolean; calls: ToolCallLite[] }> {
  const batches: Array<{ concurrencySafe: boolean; calls: ToolCallLite[] }> = [];
  let current: ToolCallLite[] | null = null;
  let currentSafe = false;

  for (const call of toolCalls) {
    const tool = toolsByName.get(call.name);
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(call.arguments || '{}') as Record<string, unknown>;
    } catch {
      args = {};
    }
    const safe = tool
      ? concurrencyFlag(args, tool.inputSchema, tool)
      : false;

    if (!current) {
      current = [call];
      currentSafe = safe;
      continue;
    }
    if (safe && currentSafe) {
      current.push(call);
    } else {
      batches.push({ concurrencySafe: currentSafe, calls: current });
      current = [call];
      currentSafe = safe;
    }
  }
  if (current?.length) {
    batches.push({ concurrencySafe: currentSafe, calls: current });
  }
  return batches;
}

export async function runToolCallsPartitioned(
  ctx: AgentExecutionContext,
  toolCalls: ToolCallLite[],
  tools: WorkerTool[],
  maxParallel: number = 8
): Promise<Array<{ toolCallId: string; name: string; result: string }>> {
  const byName = new Map(tools.map((t) => [t.name, t]));
  const parts = partitionToolCalls(toolCalls, byName);
  const outputs: Array<{ toolCallId: string; name: string; result: string }> = [];

  for (const part of parts) {
    if (part.calls.length === 0) continue;
    if (part.concurrencySafe) {
      for (let i = 0; i < part.calls.length; i += maxParallel) {
        const group = part.calls.slice(i, i + maxParallel);
        const settled = await Promise.all(
          group.map(async (tc) => {
            const tool = byName.get(tc.name);
            if (!tool) {
              return {
                toolCallId: tc.id,
                name: tc.name,
                result: `<tool_use_error>No such tool available: ${tc.name}</tool_use_error>`,
              };
            }
            let input: Record<string, unknown>;
            try {
              input = tool.inputSchema.parse(JSON.parse(tc.arguments || '{}')) as Record<string, unknown>;
            } catch (e) {
              return {
                toolCallId: tc.id,
                name: tc.name,
                result: `<tool_use_error>${e instanceof Error ? e.message : 'Invalid tool input'}</tool_use_error>`,
              };
            }
            try {
              const out = await tool.execute(ctx, input);
              return { toolCallId: tc.id, name: tc.name, result: out };
            } catch (e) {
              return {
                toolCallId: tc.id,
                name: tc.name,
                result: `<tool_use_error>${e instanceof Error ? e.message : String(e)}</tool_use_error>`,
              };
            }
          })
        );
        outputs.push(...settled);
      }
    } else {
      for (const tc of part.calls) {
        const tool = byName.get(tc.name);
        if (!tool) {
          outputs.push({
            toolCallId: tc.id,
            name: tc.name,
            result: `<tool_use_error>No such tool: ${tc.name}</tool_use_error>`,
          });
          continue;
        }
        let input: Record<string, unknown>;
        try {
          input = tool.inputSchema.parse(JSON.parse(tc.arguments || '{}')) as Record<string, unknown>;
        } catch (e) {
          outputs.push({
            toolCallId: tc.id,
            name: tc.name,
            result: `<tool_use_error>${e instanceof Error ? e.message : 'Invalid tool input'}</tool_use_error>`,
          });
          continue;
        }
        try {
          const out = await tool.execute(ctx, input);
          outputs.push({ toolCallId: tc.id, name: tc.name, result: out });
        } catch (e) {
          outputs.push({
            toolCallId: tc.id,
            name: tc.name,
            result: `<tool_use_error>${e instanceof Error ? e.message : String(e)}</tool_use_error>`,
          });
        }
      }
    }
  }
  return outputs;
}
