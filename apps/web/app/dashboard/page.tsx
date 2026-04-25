import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';
import { redirect } from 'next/navigation';

export default async function DashboardPage() {
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect('/login?callbackUrl=%2Fdashboard');
  }

  try {
    const ensured = await ensureWebWorkspace({
      webUserId: session.user.id,
      email,
      name: session.user.name ?? null,
    });

    return (
      <main className="bg-white py-16 sm:py-20">
        <div className={mktContainer}>
          <p className={mktKickerPill}>Dashboard</p>
          <h1 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Welcome to Paper</h1>
          <p className="mt-3 max-w-2xl font-sans text-sm leading-relaxed text-neutral-700">
            Your account is ready. This is a temporary dashboard shell while meetings, recordings,
            and workspace tools are still being wired in.
          </p>

          <div className="mt-10 grid gap-4 md:grid-cols-3">
            <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="font-sans text-xs font-medium uppercase tracking-[0.08em] text-neutral-500">
                Account
              </p>
              <h2 className="mt-3 font-sans text-lg font-semibold text-neutral-900">
                {session.user.name || email}
              </h2>
              <p className="mt-2 font-sans text-sm text-neutral-700">{email}</p>
            </section>

            <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="font-sans text-xs font-medium uppercase tracking-[0.08em] text-neutral-500">
                Workspace
              </p>
              <h2 className="mt-3 font-sans text-lg font-semibold text-neutral-900">
                Personal workspace
              </h2>
              <p className="mt-2 break-all font-mono text-xs text-neutral-600">
                {ensured.workspaceId}
              </p>
            </section>

            <section className="rounded-xl border border-neutral-200 bg-neutral-50 p-5 shadow-sm">
              <p className="font-sans text-xs font-medium uppercase tracking-[0.08em] text-neutral-500">
                Next
              </p>
              <p className="mt-3 font-sans text-sm leading-relaxed text-neutral-700">
                Meetings, transcripts, and recording workflows will land here next.
              </p>
            </section>
          </div>
        </div>
      </main>
    );
  } catch (error) {
    console.error('[dashboard] ensure-user failed', error);
    return (
      <main className="bg-white py-16 sm:py-20">
        <div className={mktContainer}>
          <p className={mktKickerPill}>Dashboard</p>
          <h1 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Welcome to Paper</h1>
          <div className="mt-8 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
            <p className="font-sans text-sm leading-relaxed text-neutral-700">
              We could not finish preparing your workspace just yet. Please make sure
              `@paper/workers` is running and local D1 migrations have been applied, then try again.
            </p>
          </div>
        </div>
      </main>
    );
  }
}
