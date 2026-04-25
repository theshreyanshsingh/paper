# Meeting copilot (LangGraph)

- **State:** per-meeting, including `meetingId`, `workspaceId`, `liveTail`, `ragContext`, and chat turns.
- **Bootstrap:** refresh recency (tail) + pgvector top-k; optional rolling `meeting_synthesis` for long calls.
- **Barge-in:** the latest user message is highest priority; avoid stale tool chains blocking new turns.
- **Tools (planned wiring):** `search_transcript_semantic`, `get_transcript_window`, `get_current_tail`, optional `summarize_range`.

The compiled graph is created in `apps/jobs/src/agents/meeting-copilot/create-graph.ts` and is covered by a unit test in that package.
