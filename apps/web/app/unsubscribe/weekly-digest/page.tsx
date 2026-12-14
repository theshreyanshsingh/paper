import type { Metadata } from 'next';
import Link from 'next/link';
import { PaperStatusCard } from '@/components/paper-status-card';

export const metadata: Metadata = {
  title: 'Weekly digest emails',
  robots: { index: false, follow: false },
};

type Props = { searchParams: Promise<{ u?: string | string[]; t?: string | string[]; status?: string | string[] }> };

const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
const button = 'inline-flex rounded-md bg-neutral-900 px-3 py-2 text-sm font-semibold text-white hover:bg-neutral-800';

/**
 * Public landing page for the digest's "Unsubscribe" link (no sign-in). A GET never changes
 * anything, because mail scanners prefetch links: the user confirms with a POST to the signed
 * endpoint, which redirects back here with `status`.
 */
export default async function WeeklyDigestUnsubscribePage({ searchParams }: Props) {
  const q = await searchParams;
  const status = one(q.status);
  const u = one(q.u);
  const t = one(q.t);

  if (status === 'done') {
    return (
      <PaperStatusCard
        title="You're unsubscribed"
        message="You won't get the weekly digest anymore. You can turn it back on in Settings → Notifications."
      >
        <Link href="/dashboard" className={button}>
          Open Paper
        </Link>
      </PaperStatusCard>
    );
  }
  if (status === 'error') {
    return (
      <PaperStatusCard
        title="Something went wrong"
        message="We couldn't update your email settings. Try the link again in a minute, or turn the digest off in Settings → Notifications."
      />
    );
  }
  if (status === 'invalid' || !u || !t) {
    return (
      <PaperStatusCard
        title="This link doesn't work"
        message="The unsubscribe link is incomplete or invalid. You can turn the weekly digest off in Settings → Notifications."
      >
        <Link href="/dashboard" className={button}>
          Open Paper
        </Link>
      </PaperStatusCard>
    );
  }

  const action = `/api/email/unsubscribe/weekly-digest?${new URLSearchParams({ u, t }).toString()}`;
  return (
    <PaperStatusCard
      title="Unsubscribe from the weekly digest?"
      message="You'll stop getting the Saturday email that recaps your meetings. Other Paper emails are not affected."
    >
      <form method="post" action={action}>
        <input type="hidden" name="from" value="page" />
        <button type="submit" className={button}>
          Unsubscribe
        </button>
      </form>
    </PaperStatusCard>
  );
}
