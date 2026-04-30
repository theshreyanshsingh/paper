import type { ZodType } from 'zod';
import type { AgentExecutionContext } from '../context';

export type WorkerTool = {
  name: string;
  description: string;
  parametersJsonSchema: Record<string, unknown>;
  /** When true alongside others in a batch that are all concurrency-safe — may run parallel */
  isConcurrencySafe: boolean | ((args: Record<string, unknown>) => boolean);
  inputSchema: ZodType<Record<string, unknown>>;
  execute: (ctx: AgentExecutionContext, input: Record<string, unknown>) => Promise<string>;
};

export function concurrencyFlag(
  args: Record<string, unknown>,
  schema: ZodType<Record<string, unknown>>,
  tool: WorkerTool
): boolean {
  const parsed = schema.safeParse(args);
  if (!parsed.success) return false;
  if (typeof tool.isConcurrencySafe === 'boolean') return tool.isConcurrencySafe;
  return tool.isConcurrencySafe(parsed.data);
}
