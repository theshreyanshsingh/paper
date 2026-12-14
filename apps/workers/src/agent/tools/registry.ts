import { z } from 'zod';
import type { WorkerTool } from './types';
import { buildRecordingTools } from './recordingTools';
import { buildWebSearchTool } from './webSearchTool';
import { buildVerifyWebSourceTool } from './verifyWebSourceTool';

/** JSON Schema fragments for OpenAI tools list (passed to providers as-is). */
const echoSchema = {
  type: 'object',
  properties: { message: { type: 'string', description: 'Text to echo back' } },
  required: ['message'],
  additionalProperties: false,
} as const;

const delegateSchema = {
  type: 'object',
  properties: { task: { type: 'string', description: 'Focused sub-task for the sub-agent' } },
  required: ['task'],
  additionalProperties: false,
} as const;

export function buildAgentTools(opts: {
  runDelegate: (task: string) => Promise<string>;
  /** When false, `paper_delegate` is not offered (e.g. next level would exceed max depth). */
  enableDelegate?: boolean;
  /** Dashboard “Deep research” — Tavily `paper_web_search` + `paper_verify_web_source`. */
  enableWebSearch?: boolean;
}): WorkerTool[] {
  const recording = buildRecordingTools();
  const webTools: WorkerTool[] =
    opts.enableWebSearch === true
      ? [
          buildWebSearchTool({
            defaultMaxResults: 12,
            defaultSearchDepth: 'advanced',
          }),
          buildVerifyWebSourceTool(),
        ]
      : [];

  const echo: WorkerTool = {
    name: 'paper_echo',
    description: 'Echo a short string. Read-only; safe to run in parallel with other read-only tools.',
    parametersJsonSchema: echoSchema as unknown as Record<string, unknown>,
    isConcurrencySafe: true,
    inputSchema: z.object({ message: z.string().min(1).max(4000) }),
    async execute(_ctx, input) {
      return String(input.message);
    },
  };

  const delegate: WorkerTool = {
    name: 'paper_delegate',
    description:
      'Delegates work to a short-lived sub-agent thread (bounded turns). Use for separable sub-tasks.',
    parametersJsonSchema: delegateSchema as unknown as Record<string, unknown>,
    isConcurrencySafe: false,
    inputSchema: z.object({ task: z.string().min(1).max(8000) }),
    async execute(_ctx, input) {
      return opts.runDelegate(String(input.task));
    },
  };

  return [...recording, echo, ...(opts.enableDelegate === false ? [] : [delegate]), ...webTools];
}
