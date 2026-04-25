import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

const bullets = [
  'D1 for app rows; R2 for meeting audio/video; Postgres+pgvector for embeddings; Redis for queue consumers.',
  'SSE transcript streaming with cursors; WebSocket for bidirectional copilot during meetings.',
  'Versioned .sql in apps/workers/migrations; apply with wrangler d1 — no ORM engines.',
  'Zod at API and queue edges; @paper/shared is the one contract for web, extension, and workers.',
  'LangGraph with meeting-scoped checkpointer; tools enforce workspace and meeting scope.',
] as const;

export function UnderTheHood() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-16 sm:py-20`}>
        <p className={mktKickerPill}>Under the hood</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Why Paper is careful</h2>
        <ul className="mt-8 space-y-3 font-sans text-sm leading-relaxed text-neutral-800">
          {bullets.map((b) => (
            <li key={b} className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
              {b}
            </li>
          ))}
        </ul>
      </div>
    </MotionSection>
  );
}
