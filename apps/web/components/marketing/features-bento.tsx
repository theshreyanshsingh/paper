import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

const features = [
  { t: 'Meet / Teams / Zoom (web)', d: 'First-class adapters, tested URL rules, shadow-DOM safe overlays.' },
  { t: 'Workspaces + orgs', d: 'Every meeting and vector is scoped. Personal workspace on signup, no special case.' },
  { t: 'SSE + WebSocket', d: 'Transcript via SSE, agent over WS, shared event types in @paper/shared.' },
  { t: 'Vector RAG', d: 'Chunked embeddings and meeting-scoped filters via pgvector; transcript rows stay in D1.' },
  { t: 'Resend', d: 'Transactional “transcript ready” mail with idempotency keys and opt-in.' },
  { t: 'Cloudflare Workers + D1', d: 'Edge API with D1, R2, and Queues; optional local Redis for job consumers.' },
  { t: 'Event-driven jobs', d: 'Redis/Queues consumers for STT, embed, email—workspace id on every payload.' },
  { t: 'LangGraph copilot', d: 'Meeting thread per session, barge-in friendly bootstrap with tail + retrieval.' },
  { t: 'Self-host docs', d: 'docker-compose, .env.example, and SECURITY.md for responsible deployment.' },
] as const;

export function FeaturesBento() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-16 sm:py-20`}>
        <p className={mktKickerPill}>What Paper is</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>
          Everything you need to run a meeting copilot
        </h2>
        <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div
              key={f.t}
              className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-5 transition hover:border-neutral-300 hover:shadow-sm"
            >
              <h3 className="font-sans text-sm font-semibold text-neutral-900">{f.t}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-800">{f.d}</p>
            </div>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
