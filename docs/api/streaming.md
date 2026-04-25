# Streaming API (SSE + WebSocket)

## Transcript (SSE)

- **Path:** `GET /v1/workspaces/:ws/meetings/:m/transcript/stream`
- **Headers:** `text/event-stream`, optional `Last-Event-ID` or `?after=` / `?afterSequence=` for resume
- **Behavior:** Long-lived stream: D1 is polled every ~2s for new `transcript_segments`; heartbeats ~20s; default `maxMs` 30 minutes (override with `?maxMs=`).
- **Payloads:** `TranscriptSseData` in `@paper/shared` (`segment` and `heartbeat` variants)

## Agent (WebSocket, recommended)

- **Path:** `GET /v1/workspaces/:ws/meetings/:m/agent/ws` (Upgrade: websocket)
- Full duplex: client sends `AgentClientMessage`, server streams `AgentServerMessage` (see `packages/shared/src/stream/ws.ts`).

CORS: allow the extension origin in Workers configuration for your deployment host.
