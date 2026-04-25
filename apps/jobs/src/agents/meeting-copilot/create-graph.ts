import type { BaseCheckpointSaver } from '@langchain/langgraph-checkpoint';
import { MemorySaver } from '@langchain/langgraph';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { z } from 'zod';
import { searchTranscriptSemantic } from './tools';

const MeetingState = Annotation.Root({
  messages: Annotation<string[]>({
    reducer: (a, b) => a.concat(b),
    default: () => [],
  }),
  meetingId: Annotation<string>,
  workspaceId: Annotation<string>,
  liveTail: Annotation<string | undefined>({
    reducer: (_a, b) => b,
    default: () => undefined,
  }),
  ragContext: Annotation<string | undefined>({
    reducer: (_a, b) => b,
    default: () => undefined,
  }),
});

const bootstrapContextSchema = z.object({
  meetingId: z.string().min(1),
  workspaceId: z.string().min(1),
  liveTail: z.string().optional(),
  lastUser: z.string().min(1),
});

export function createMeetingGraph(opts?: { checkpointer?: BaseCheckpointSaver }) {
  const checkpointer = opts?.checkpointer ?? new MemorySaver();
  const rag = async (state: {
    meetingId: string;
    workspaceId: string;
    messages: string[];
  }) => {
    const last = state.messages.filter(Boolean).at(-1) ?? '';
    if (!last) {
      return { ragContext: undefined };
    }
    const toolOut = await searchTranscriptSemantic({
      query: last,
      topK: 6,
      meetingId: state.meetingId,
      workspaceId: state.workspaceId,
    });
    return { ragContext: toolOut };
  };

  const copilot = (state: {
    meetingId: string;
    workspaceId: string;
    liveTail?: string;
    ragContext?: string;
    messages: string[];
  }) => {
    const tail = state.liveTail ? `\nLive tail (recency):\n${state.liveTail}\n` : '';
    const rag = state.ragContext ? `\nRAG (tool JSON):\n${state.ragContext}\n` : '';
    const last = state.messages.filter(Boolean).at(-1) ?? '';
    const reply = `(Paper) Meeting ${state.meetingId} in workspace ${state.workspaceId}.${tail}${rag}\nI am here to help; ask about decisions, open questions, or summarize. Latest ask: ${last}`;
    return { messages: [reply] };
  };

  return new StateGraph(MeetingState)
    .addNode('rag', rag)
    .addNode('copilot', copilot)
    .addEdge(START, 'rag')
    .addEdge('rag', 'copilot')
    .addEdge('copilot', END)
    .compile({ checkpointer });
}

/** Postgres `langgraph_checkpoints` (runs package migrations via `.setup()`). */
export async function createMeetingGraphPostgres(): Promise<ReturnType<typeof createMeetingGraph>> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    return createMeetingGraph();
  }
  const saver = PostgresSaver.fromConnString(url);
  await saver.setup();
  return createMeetingGraph({ checkpointer: saver });
}

export function runMeetingGraphOnce(input: z.infer<typeof bootstrapContextSchema>) {
  const g = createMeetingGraph();
  const v = bootstrapContextSchema.parse(input);
  const threadId = `${v.workspaceId}:${v.meetingId}`;
  return g.invoke(
    {
      meetingId: v.meetingId,
      workspaceId: v.workspaceId,
      liveTail: v.liveTail,
      messages: [v.lastUser],
    },
    { configurable: { thread_id: threadId } }
  );
}
